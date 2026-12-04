import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, rename, rm, statfs, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { cleanModel, MAX_MODEL_BYTES, modelProblem, objectInfoSchema } from "../../src/server/mango/model-file";
import { BLENDER_FPS, metaSchema, type BlenderJob, type BlenderSize, type CaptionPicture } from "../../src/server/mango/blender-jobs";
import { openRegular } from "../../src/server/storage/regular-file";
import { pictureKey, readFromBox, reallyInBox, stageBox, takePng } from "./box";
import { runLimited, type Limited } from "./limited";
import { spokenCaptions } from "./words";

// SECURITY CONTROL: the seven jobs of a 3D film. Each runs Blender, when it needs it, in a box made new for it beside the
// film folder and removed afterwards; only named outputs are taken from the box into the film folder.

const exec = promisify(execFile);
const GiB = 1024 ** 3;
const MINUTE = 60_000;
const MAX_PICTURE = 12 * 1024 * 1024;
const MAX_META = 256 * 1024;
const BYTES_PER_FRAME = 2.5 * 1024 * 1024;
const SPARE_BYTES = 5 * GiB;
const SAME_DB = 60;

export const LIMITS = { memoryBytes: 6 * GiB, boxBytes: 2 * GiB, metaMs: 3 * MINUTE, objectMs: 5 * MINUTE, stillsMs: 10 * MINUTE, framesMs: 20 * MINUTE, pollMs: 2000 };

export interface BlenderDeps {
  /** How Blender is started on a script in a box: the sandbox (sandbox.ts); a stand-in in tests. */
  command(box: string, script: string, args: string[]): { cmd: string; args: string[]; env: Record<string, string> };
  kitDir: string;
  /** The cartoon world's model library (engine-kit/cartoon-world). */
  worldDir: string;
  limits: typeof LIMITS;
  /** Draws the captions of these texts as pictures into `outDir`. */
  captions(texts: CaptionPicture[], outDir: string): Promise<void>;
  freeBytes?(dir: string): Promise<number>;
}

export interface JobEnd {
  code: number | null;
  timedOut: boolean;
  /** A plain reason, when the helper itself stopped or refused the job. */
  error?: string;
}

const free = async (dir: string) => {
  const s = await statfs(dir);
  return s.bavail * s.bsize;
};
const frameName = (n: number) => `f_${String(n).padStart(4, "0")}.png`;
const has = async (file: string) => (await lstat(file).catch(() => null))?.isFile() === true;
const stoppedBy = (r: Limited): JobEnd => ({
  code: r.code, timedOut: r.timedOut,
  ...(r.over === "memory" && { error: "Blender used too much memory and was stopped. Make the scene lighter." }),
  ...(r.over === "disk" && { error: "Blender used too much disk space and was stopped." }),
});

export async function runBlenderJob(d: BlenderDeps, filmDir: string, job: BlenderJob, o: { signal: AbortSignal; onLine(line: string): void; size?: BlenderSize }): Promise<JobEnd> {
  const videoDir = path.dirname(filmDir);
  const store = path.join(filmDir, "frames3d");
  const boxes: string[] = [];
  const newBox = async () => {
    const box = path.join(videoDir, `blender-box-${randomBytes(6).toString("hex")}`);
    await mkdir(box, { mode: 0o700 });
    boxes.push(box);
    await stageBox(box, filmDir, d.kitDir, d.worldDir);
    // The kit draws 1080x1920 unless told otherwise.
    if (o.size === "720x1280") await writeFile(path.join(box, "out", "size.json"), "[720, 1280]");
    return box;
  };
  // After Blender has run, nothing is written into its box any more: what is being checked is put in a folder of the
  // helper's own, which the sandbox never saw.
  const ownFolder = async () => {
    const dir = path.join(videoDir, `blender-take-${randomBytes(6).toString("hex")}`);
    await mkdir(dir, { mode: 0o700 });
    boxes.push(dir);
    return dir;
  };
  const blender = (box: string, args: string[], timeoutMs: number) =>
    runLimited(d.command(box, path.join(box, "run.py"), args), { box, timeoutMs, ...d.limits, signal: o.signal, onLine: o.onLine });
  const fail = (error: string): JobEnd => ({ code: 1, timedOut: false, error });
  const ok: JobEnd = { code: 0, timedOut: false };

  const stills = async (box: string, times: number[]) => {
    const r = await blender(box, ["stills", ...times.map(String)], d.limits.stillsMs);
    return { r, files: times.map((t) => path.join(box, "out", "stills", `t_${t}.png`)) };
  };

  try {
    // Leftovers of a helper that was killed: a box is only ever used by the one job running now.
    for (const f of await readdir(videoDir)) if (/^blender-(box|take)-/.test(f)) await rm(path.join(videoDir, f), { recursive: true, force: true });

    switch (job.kind) {
      case "b_clean": {
        await rm(store, { recursive: true, force: true });
        return ok;
      }
      case "b_meta": {
        const box = await newBox();
        const r = await blender(box, ["meta"], d.limits.metaMs);
        if (r.code !== 0 || r.timedOut || r.over) return stoppedBy(r);
        let raw: unknown;
        try {
          const file = path.join(box, "out", "meta.json");
          if (!(await reallyInBox(box, file))) throw new Error("not in the box");
          const fh = await openRegular(file);
          try {
            raw = (await fh.stat()).size > MAX_META ? undefined : JSON.parse(await fh.readFile("utf8"));
          } finally {
            await fh.close();
          }
        } catch { /* told below */ }
        const meta = metaSchema.safeParse(raw);
        if (!meta.success) {
          o.onLine(`film.py's DUR, EV or TEXTS are not right: ${meta.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "value"}: ${i.message}`).join("; ")}`.slice(0, 500));
          return { code: 1, timedOut: false };
        }
        const { dur, ev, texts, lines } = meta.data;
        let spoken: Awaited<ReturnType<typeof spokenCaptions>> | undefined;
        try {
          if (lines) spoken = await spokenCaptions(filmDir, dur, lines);
        } catch (e) {
          o.onLine((e as Error).message.slice(0, 500));
          return { code: 1, timedOut: false };
        }
        const write = async (name: string, body: unknown) => {
          await rm(path.join(filmDir, name), { recursive: true, force: true });
          if (body !== undefined) await writeFile(path.join(filmDir, name), JSON.stringify(body), { flag: "wx" });
        };
        await write("events.json", { dur, ev, lines });
        await write("texts3d.json", texts);
        await write("words3d.json", spoken?.words);
        if (spoken) await write("cues.json", spoken.cues); // a film without LINES keeps the cues it wrote itself
        try {
          const words = (spoken?.words ?? []).map((w) => ({ id: w.id, text: w.text, style: "word" as const }));
          await d.captions([...texts, ...words], path.join(filmDir, "captions3d"));
        } catch (e) {
          o.onLine(e instanceof Error ? e.message.slice(0, 300) : "the captions could not be drawn");
          return { code: 1, timedOut: false };
        }
        return ok;
      }
      case "b_stills": {
        const box = await newBox();
        const { r, files } = await stills(box, job.times);
        const own = await ownFolder();
        const dir = path.join(filmDir, "stills");
        await mkdir(dir, { recursive: true });
        for (const [i, from] of files.entries()) {
          const png = path.join(own, "taken.png");
          if (!(await takePng(box, from, png, MAX_PICTURE))) continue;
          const to = path.join(dir, `t_${job.times[i]}.jpg`);
          await rm(to, { recursive: true, force: true });
          // A picture that cannot be read is left out: the asker is told that frame was not made.
          await exec("ffmpeg", ["-nostdin", "-v", "error", "-y", "-f", "png_pipe", "-i", png, "-frames:v", "1", "-q:v", "3", to], { timeout: MINUTE }).catch(() => rm(to, { force: true }));
        }
        return stoppedBy(r);
      }
      case "b_same": {
        // The same times, drawn in order and in reverse, each run in a box of its own.
        const one = await newBox();
        const first = await stills(one, job.times);
        if (first.r.code !== 0) return stoppedBy(first.r);
        const two = await newBox();
        const second = await stills(two, [...job.times].reverse());
        if (second.r.code !== 0) return stoppedBy(second.r);
        const own = await ownFolder();
        for (const t of job.times) {
          const name = `t_${t}.png`;
          const a = path.join(own, "a.png");
          const b = path.join(own, "b.png");
          if (!(await takePng(one, path.join(one, "out", "stills", name), a, MAX_PICTURE)) || !(await takePng(two, path.join(two, "out", "stills", name), b, MAX_PICTURE))) return fail(`No frame was made for t=${t}s.`);
          const { stderr } = await exec("ffmpeg", ["-nostdin", "-hide_banner", "-f", "png_pipe", "-i", a, "-f", "png_pipe", "-i", b, "-lavfi", "psnr", "-f", "null", "-"], { timeout: MINUTE });
          const db = /average:(inf|[\d.]+)/.exec(stderr)?.[1];
          if (db === undefined) return fail("The two frames could not be compared.");
          o.onLine(db === "inf" || Number(db) >= SAME_DB ? `SAME t=${t} ${db}` : `BAD t=${t} ${db}`);
        }
        return ok;
      }
      case "b_object": {
        const dir = path.join(filmDir, "objects3d");
        // Nothing of an earlier try may pass for this one's. A link in the folder's place is removed, never followed.
        const there = await lstat(dir).catch(() => null);
        if (there && !there.isDirectory()) await rm(dir, { force: true });
        const to = (ext: string) => path.join(dir, `${job.name}.${ext}`);
        for (const ext of ["glb", "jpg", "json"]) await rm(to(ext), { recursive: true, force: true });
        const box = await newBox();
        const r = await blender(box, ["object", job.name], d.limits.objectMs);
        if (r.code !== 0 || r.timedOut || r.over) return stoppedBy(r);
        const refuse = (why: string): JobEnd => {
          o.onLine(`FILM ERROR: obj_${job.name}.py: ${why}`.slice(0, 500));
          return { code: 1, timedOut: false };
        };
        // Everything is read once, into this helper's own hands; what is checked is what is written.
        const model = await readFromBox(box, path.join(box, "out", "object.glb"), MAX_MODEL_BYTES);
        if (!model) return refuse("no model file of at most 1 MB was made. Make the object simpler.");
        const wrong = modelProblem(model);
        if (wrong) return refuse(wrong);
        const clean = cleanModel(model);
        if (clean.length > MAX_MODEL_BYTES) return refuse("no model file of at most 1 MB was made. Make the object simpler.");
        const about = await readFromBox(box, path.join(box, "out", "object.json"), MAX_META);
        let info: unknown;
        try {
          info = about && JSON.parse(about.toString("utf8"));
        } catch { /* told below */ }
        if (!about || !objectInfoSchema.safeParse(info).success) return refuse("its size, colours or swing are not usable (each side 0.05 to 30 metres, up to 6 colours).");
        const own = await ownFolder();
        const png = path.join(own, "object.png");
        if (!(await takePng(box, path.join(box, "out", "object.png"), png, MAX_PICTURE))) return refuse("no check picture was made.");
        const jpg = path.join(own, "object.jpg");
        const drawn = await exec("ffmpeg", ["-nostdin", "-v", "error", "-y", "-f", "png_pipe", "-i", png, "-frames:v", "1", "-q:v", "3", jpg], { timeout: MINUTE }).then(() => true, () => false);
        if (!drawn) return refuse("no check picture was made.");
        await mkdir(dir, { recursive: true });
        // Beside the target and renamed over it: whole, never through a link, and the same object asked twice does not clash.
        for (const [ext, bytes] of [["glb", clean], ["json", about]] as const) {
          const tmp = `${to(ext)}.${randomBytes(6).toString("hex")}.tmp`;
          await writeFile(tmp, bytes, { flag: "wx" });
          await rename(tmp, to(ext));
        }
        await rename(jpg, to("jpg"));
        return stoppedBy(r);
      }
      case "b_frames": {
        const box = await newBox();
        const key = await pictureKey(box);
        const dir = path.join(store, key);
        for (const other of await readdir(store).catch(() => [])) if (other !== key) await rm(path.join(store, other), { recursive: true, force: true });
        if ((await readdir(dir).catch(() => [])).length === 0) {
          const need = job.total * BYTES_PER_FRAME + SPARE_BYTES;
          if ((await (d.freeBytes ?? free)(videoDir)) < need) return fail(`Not enough free disk space: this film needs about ${Math.ceil(need / GiB)} GB free.`);
        }
        await mkdir(dir, { recursive: true });
        const asked = Array.from({ length: job.to - job.from + 1 }, (_, i) => job.from + i);
        const skip: number[] = [];
        for (const n of asked) if (await has(path.join(dir, frameName(n)))) skip.push(n);
        o.onLine(`frames ${job.from}-${job.to}: ${skip.length} already drawn`);
        if (skip.length === asked.length) return ok;
        await writeFile(path.join(box, "out", "skip.json"), JSON.stringify(skip));
        let r: Limited;
        try {
          r = await blender(box, ["frames", String(job.from), String(job.to)], d.limits.framesMs);
        } finally {
          // Also after a stop or a failure: what was finished is kept. The kit renames a frame into place only when whole.
          for (const n of asked) {
            if (skip.includes(n)) continue;
            const tmp = path.join(dir, `.${frameName(n)}.tmp`);
            if (await takePng(box, path.join(box, "out", "frames", frameName(n)), tmp, MAX_PICTURE)) await rename(tmp, path.join(dir, frameName(n)));
          }
        }
        return stoppedBy(r);
      }
      case "b_encode": {
        const dir = path.join(store, await pictureKey(await newBox()));
        let missing = 0;
        for (let n = 1; n <= job.total; n++) if (!(await has(path.join(dir, frameName(n))))) missing++;
        if (missing > 0) return fail(`${missing} frames are missing, so no video was made.`);
        const out = path.join(filmDir, "video.mp4");
        const tmp = path.join(filmDir, ".video.tmp.mp4");
        await rm(tmp, { recursive: true, force: true });
        await exec("ffmpeg", ["-nostdin", "-v", "error", "-y", "-framerate", String(BLENDER_FPS), "-start_number", "1", "-i", path.join(dir, "f_%04d.png"), "-frames:v", String(job.total), "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", tmp], { timeout: 15 * MINUTE, signal: o.signal });
        await rm(out, { recursive: true, force: true });
        await rename(tmp, out);
        return ok;
      }
      default:
        return fail("The render helper does not know this job.");
    }
  } catch (e) {
    if (o.signal.aborted) return { code: null, timedOut: false };
    return fail(e instanceof Error && /link or too many files|object files/.test(e.message) ? e.message : "The render helper could not run the job.");
  } finally {
    for (const box of boxes) await rm(box, { recursive: true, force: true }).catch(() => undefined);
  }
}
