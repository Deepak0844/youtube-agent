import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { ToolMessage, type McpContent, type McpTool } from "@/server/engine/mcp/protocol";
import { notSpoken } from "./read-time";
import { RendererUnavailable } from "./blender-renderer";
import { runChild, type ChildRegistry } from "@/server/render/child";
import { copyRegular, openRegular } from "@/server/storage/regular-file";
import { noLinks, safeWorkPath } from "@/server/engine/mcp/work-paths";
import type { MangoJob, MangoRequest, MangoSize } from "./jobs";
import { OBJECT_NAME } from "./model-file";
import { stillTime, type Drawn } from "./renderer";
import type { AiStep } from "./steps";
import { syncFilm, type SyncOptions } from "./sync";
import { approvedProblem, parseLines, type FilmLine, type Voiced } from "./voice";
import { filmOverlaps } from "./overlap";

// The AI's only hands on a film: it cannot run anything itself. Every tool first copies its film (sync.ts), asks the
// renderer for one fixed job, and answers with pictures or a few lines, never a long log.

export const MILESTONES = ["page written", "first frames", "contact sheet pass", "readcheck pass", "sound pass", "film done"] as const;
export type Milestone = (typeof MILESTONES)[number];

/** Runs ffmpeg with fixed arguments and returns what it printed (its log goes to stderr, which runChild captures too). */
export type Ffmpeg = (args: string[]) => Promise<string>;
export const ffmpegRunner = (ctx: StageContext, registry?: ChildRegistry, timeoutMs = 120_000): Ffmpeg => async (args) => {
  const lines: string[] = [];
  const r = await runChild({
    command: "ffmpeg", args: ["-nostdin", "-hide_banner", ...args], cwd: ctx.attemptDir, envAllow: ["PATH"], timeoutMs,
    maxOutputBytes: 2 * 1024 * 1024, signal: ctx.signal, stageRunId: ctx.claim.stageRunId, onLine: (l) => { lines.push(l); if (lines.length > 4000) lines.shift(); },
  }, { registry });
  if (r.code !== 0) throw new KnownFailure(`ffmpeg failed: ${lines.slice(-3).join(" | ")}`.slice(0, 400));
  return lines.join("\n");
};

export interface FilmToolDeps {
  ctx: StageContext;
  renderer: {
    run(ctx: StageContext, req: MangoRequest): Promise<Drawn>;
    finish(ctx: StageContext, videoId: string, o: { fps: 24 | 30; grain: number }): Promise<{ finalPath: string; mixPath: string }>;
  };
  videoId: string;
  filmDir: string;
  workDir: string;
  /** A free-form 3D film may bring model files in. */
  sync?: SyncOptions;
  size: MangoSize;
  ffmpeg: Ffmpeg;
  onMilestone?(m: Milestone): void;
  /** Voices lines with the studio's voice. Absent = this step may not change the voice. */
  voice?(lines: FilmLine[]): Promise<Voiced>;
  /** Pictures this run may see: a sheet is one, each still is one. Every picture is re-read by all later replies. */
  maxPictures?: number;
  /** A 3D film (film.py in Blender): the tools say so instead of speaking of a web page. */
  three?: boolean;
  /** A browser cartoon film (film.js in the app's own 3D kit). */
  cartoon?: boolean;
  /** Anything in 3D uses ./app/captions.js; allow window.TEXTS returning [] when no extra labels exist. */
  allowNoTexts?: boolean;
  /** Told when a tool finds the drawer gone: more AI work cannot fix that, so the app can stop the run. */
  onDrawerLost?(e: RendererUnavailable): void;
  /** The narration the owner approved: nothing else is voiced. */
  approvedLines?: readonly FilmLine[];
  /** A 3D film's drawing steps only: draws film/obj_<name>.py alone. Absent = this step builds no objects. */
  object?(name: string): Promise<void>;
}

/** The 3D steps that write the film's drawing code: the test pictures are already the whole film's code. */
export const buildsObjects = (three: boolean, step: AiStep): boolean => three && step !== "treatment";
const MAX_OBJECTS = 2;
const MAX_CHECKS = 2;

const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
const obj = (a: unknown): Record<string, unknown> => (typeof a === "object" && a !== null ? (a as Record<string, unknown>) : {});
const time = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 600;
const say = (text: string): McpContent[] => [{ type: "text", text }];
const noArgs = { type: "object", properties: {}, additionalProperties: false };

async function picture(file: string): Promise<McpContent> {
  const fh = await openRegular(file);
  try {
    if ((await fh.stat()).size > MAX_PICTURE_BYTES) throw new KnownFailure("a picture is too big");
    return { type: "image", data: (await fh.readFile()).toString("base64"), mimeType: "image/jpeg" };
  } finally {
    await fh.close();
  }
}

export function filmTools(d: FilmToolDeps): McpTool[] {
  let pictures = 0;
  let tail: Promise<unknown> = Promise.resolve(); // one tool at a time: they share the film folder

  /** A plain reason reaches the AI (with the frame times when given); anything else becomes the fixed sentence. */
  const guarded = (fn: (a: Record<string, unknown>) => Promise<McpContent[]>) => (args: unknown) => {
    const turn = tail.then(async () => {
      try {
        return await fn(obj(args));
      } catch (e) {
        if (e instanceof ToolMessage) throw e;
        if (!(e instanceof KnownFailure)) throw e;
        if (e instanceof RendererUnavailable) d.onDrawerLost?.(e);
        const times = obj(args).times;
        throw new ToolMessage(`${Array.isArray(times) ? `At ${times.map((t) => `t=${String(t)}s`).join(", ")}: ` : ""}${e.message}`);
      }
    });
    tail = turn.catch(() => undefined);
    return turn;
  };

  const draw = async (job: MangoJob): Promise<Drawn> => {
    await syncFilm(d.workDir, d.filmDir, d.sync);
    return d.renderer.run(d.ctx, { videoId: d.videoId, size: d.size, job });
  };
  const left = () => (d.maxPictures ?? 60) - pictures;
  const needs = (n: number) => {
    if (n > left()) throw new ToolMessage(`This needs ${n} ${n === 1 ? "picture" : "pictures"} and this run has ${left()} left. Ask for fewer, or finish with what you have seen.`);
  };
  const frames = async (asked: number[]): Promise<string[]> => {
    const times = asked.map(stillTime);
    const r = await draw({ kind: "stills", times });
    return times.map((t) => {
      const f = r.files.find((x) => x === `stills/t_${t}.jpg`);
      if (!f) throw new KnownFailure(`No frame was made for t=${t}s.`);
      return path.join(d.filmDir, f);
    });
  };
  /** A scratch folder in the attempt folder, removed afterwards. */
  const scratch = async <T>(fn: (dir: string) => Promise<T>): Promise<T> => {
    const dir = path.join(d.ctx.attemptDir, `tool-${randomBytes(4).toString("hex")}`);
    await mkdir(dir);
    try {
      return await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  const events = async (): Promise<{ dur: number; ev: Array<{ t: number; type: string }> }> => {
    await draw({ kind: "events" });
    const j = JSON.parse(await readFile(path.join(d.filmDir, "events.json"), "utf8")) as { dur?: unknown; ev?: unknown };
    if (typeof j.dur !== "number" || !(j.dur > 0) || j.dur > 600) throw new KnownFailure(`${d.three || d.cartoon ? "DUR" : "window.DUR"} must be the film's length in seconds (at most 600).`);
    return { dur: j.dur, ev: Array.isArray(j.ev) ? (j.ev as Array<{ t: number; type: string }>) : [] };
  };

  const voiceTools: McpTool[] = d.voice
    ? [{
        name: "voice_lines",
        description: "Voice every line of film/lines.json ([{id, text, say?, asr?}]) with the studio's voice and check each by listening. Unchanged lines are not made again.",
        inputSchema: noArgs,
        run: guarded(async () => {
          await syncFilm(d.workDir, d.filmDir, d.sync);
          const file = await readFile(path.join(d.filmDir, "lines.json"), "utf8").catch(() => {
            throw new KnownFailure("Write film/lines.json first.");
          });
          const lines = parseLines(file);
          const why = d.approvedLines ? approvedProblem(lines, d.approvedLines) : null;
          if (why) throw new KnownFailure(why);
          const v = await d.voice!(lines);
          const each = Object.entries(v.durations).map(([id, s]) => `${id} ${s}`).join(", ");
          return say([`voiced ${Object.keys(v.durations).length} lines (seconds): ${each}. The film is timed to these lengths (the voice files are kept outside your folder).`, ...v.warnings].join("\n"));
        }),
      }]
    : [];

  const checked = new Map<string, number>();
  const objectTools: McpTool[] = d.object
    ? [{
        name: "object_check",
        description: "Build film/obj_<name>.py alone and look at it: turned three ways in a row, our main person beside it for size. At most twice for one object.",
        inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"], additionalProperties: false },
        run: guarded(async (a) => {
          const name = a.name;
          if (typeof name !== "string" || !OBJECT_NAME.test(name)) throw new ToolMessage("name is small letters, numbers and hyphens, such as road-roller.");
          const files = (await readdir(path.join(d.workDir, "film")).catch(() => [])).filter((f) => /^obj_.*\.py$/i.test(f));
          if (!files.includes(`obj_${name}.py`)) throw new ToolMessage(`Write film/obj_${name}.py first.`);
          if (files.length > MAX_OBJECTS) throw new ToolMessage(`A film builds at most ${MAX_OBJECTS} new objects: remove ${files.length - MAX_OBJECTS} of ${files.join(", ")}.`);
          const mine = await readFile(path.join(d.filmDir, "kept3d", "catalog.json"), "utf8").then((t) => JSON.parse(t) as object, () => ({}));
          if (Object.hasOwn(mine, name)) throw new ToolMessage(`"${name}" is already one of the owner's objects: use kit.add("${name}"), or give your new one another name.`);
          const before = checked.get(name) ?? 0;
          if (before >= MAX_CHECKS) throw new ToolMessage(`"${name}" has been checked twice. Use it as it is, or leave it out.`);
          needs(1);
          checked.set(name, before + 1);
          await syncFilm(d.workDir, d.filmDir, d.sync);
          await d.object!(name);
          pictures += 1;
          const made = path.join(d.filmDir, "objects3d", name);
          const { size } = JSON.parse(await readFile(`${made}.json`, "utf8")) as { size: number[] };
          return scratch(async (dir) => {
            const small = path.join(dir, "object.jpg");
            await d.ffmpeg(["-y", "-v", "error", "-i", `${made}.jpg`, "-vf", "scale=810:-2", "-q:v", "4", small]);
            return [...say(`${name}: ${size.join(" x ")} m (wide x deep x high). Left to right: from the front, from its side, and turned 35 degrees; the person is 1.7 m. Pictures left in this run: ${left()}.`), await picture(small)];
          });
        }),
      }]
    : [];

  return [
    ...voiceTools,
    ...objectTools,
    {
      name: "copy_from_ref",
      description: "Copy a file of the style's demo or the library (ref/style/demo/... or ref/core/...) into film/ as it is. from is relative to ref/, to is relative to film/.",
      inputSchema: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } }, required: ["from", "to"], additionalProperties: false },
      run: guarded(async (a) => {
        const from = typeof a.from === "string" && /^(style\/demo|core)\//.test(a.from) ? safeWorkPath(path.join(d.workDir, "ref"), a.from) : null;
        const to = typeof a.to === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*){0,2}\.(js|json|html|css|py|txt)$/.test(a.to) && !/^(voice|fonts|stills|out)\//.test(a.to) ? safeWorkPath(path.join(d.workDir, "film"), a.to) : null;
        if (!from || !to) throw new ToolMessage("from is a file under style/demo/ or core/ in ref/; to is a plain file name under film/ (.js .json .html .css .py .txt).");
        await noLinks(d.workDir, from);
        await noLinks(d.workDir, to);
        await mkdir(path.dirname(to), { recursive: true });
        await rm(to, { force: true });
        await copyRegular(from, to, 2 * 1024 * 1024);
        return say(`copied to film/${String(a.to)}`);
      }),
    },
    {
      name: "still",
      description: `Draw up to 6 frames of film/${d.three ? "film.py in Blender" : d.cartoon ? "film.js" : "index.html"} and look at them. times are seconds.`,
      inputSchema: { type: "object", properties: { times: { type: "array", items: { type: "number", minimum: 0, maximum: 600 }, minItems: 1, maxItems: 6 } }, required: ["times"], additionalProperties: false },
      run: guarded(async (a) => {
        const times = a.times;
        if (!Array.isArray(times) || times.length < 1 || times.length > 6 || !times.every(time)) throw new ToolMessage("times must be 1 to 6 numbers of seconds, 0 to 600.");
        needs(times.length);
        const files = await frames(times);
        pictures += times.length;
        return scratch(async (dir) => {
          const out: McpContent[] = say(`Frames at ${times.map((t) => `t=${t}s`).join(", ")}, in this order. Pictures left in this run: ${left()}.`);
          for (const [i, f] of files.entries()) {
            const small = path.join(dir, `${i}.jpg`);
            await d.ffmpeg(["-y", "-v", "error", "-i", f, "-vf", "scale=540:-2", "-q:v", "4", small]);
            out.push(await picture(small));
          }
          return out;
        });
      }),
    },
    {
      name: "contact_sheet",
      description: "Up to 24 frames from `from` to `to` every `step` seconds, tiled into one picture, 6 per row, left to right.",
      inputSchema: { type: "object", properties: { from: { type: "number" }, to: { type: "number" }, step: { type: "number" } }, required: ["from", "to", "step"], additionalProperties: false },
      run: guarded(async (a) => {
        const { from, to, step } = a;
        if (!time(from) || !time(to) || typeof step !== "number" || !(step >= 0.1) || to < from) throw new ToolMessage("Give from, to (seconds, to not before from) and a step of at least 0.1.");
        const times: number[] = [];
        for (let i = 0; from + i * step <= to + 1e-9 && times.length <= 24; i++) times.push(Math.round((from + i * step) * 100) / 100);
        if (times.length > 24) throw new ToolMessage("A contact sheet holds at most 24 frames: use a bigger step or a shorter range.");
        needs(1);
        const files = await frames(times);
        pictures += 1;
        return scratch(async (dir) => {
          for (const [i, f] of files.entries()) await d.ffmpeg(["-y", "-v", "error", "-i", f, "-vf", "scale=270:-2", "-q:v", "4", path.join(dir, `f_${String(i).padStart(2, "0")}.jpg`)]);
          const sheet = path.join(dir, "sheet.jpg");
          await d.ffmpeg(["-y", "-v", "error", "-framerate", "1", "-i", path.join(dir, "f_%02d.jpg"), "-vf", `tile=6x${Math.ceil(times.length / 6)}`, "-frames:v", "1", "-q:v", "4", sheet]);
          return [...say(`Frames, left to right, top to bottom, at ${times.join(", ")} s. Pictures left in this run: ${left()}.`), await picture(sheet)];
        });
      }),
    },
    {
      name: "events",
      description: d.three ? "Load film.py and export its length (DUR) and sound events (EV)." : d.cartoon ? "Load film.js and export its length (DUR) and sound events (EV)." : "Run the page and export its length (window.DUR) and sound events (window.EV).",
      inputSchema: noArgs,
      run: guarded(async () => {
        const e = await events();
        const late = await filmOverlaps(d.filmDir);
        return say(`${late.length ? `FIX, two voices at once: ${late.slice(0, 8).join("; ")}. ` : ""}length ${e.dur} s, ${e.ev.length} events: ${e.ev.slice(0, 80).map((x) => `${x.t} ${x.type}`).join(", ")}`.slice(0, 4000));
      }),
    },
    {
      name: "readcheck",
      description: d.three || d.cartoon ? "Check that every item of TEXTS stays long enough to read." : "Check that every on-screen text (window.TEXTS) stays long enough to read.",
      inputSchema: noArgs,
      run: guarded(async () => {
        const r = await draw({ kind: "readcheck" });
        if (r.code === 0) return say("readcheck: all texts pass");
        if (d.allowNoTexts && r.code === 2 && r.lines.some((l) => /never returned any text/i.test(l))) return say("readcheck: no extra on-screen labels (captions handled by app)");
        const bad = r.lines.filter((l) => l.startsWith("BAD"));
        const late = notSpoken(bad, d.approvedLines);
        if (r.code === 1 && bad.length > 0) return say(late.length ? `${late.length} texts do not stay long enough:\n${late.slice(0, 20).join("\n")}` : "readcheck: all texts pass");
        return say(`readcheck could not check: ${r.lines.slice(-3).join(" | ")}`.slice(0, 600));
      }),
    },
    {
      name: "sound_check",
      description: "Run film/mix.py against a silent picture of the film's length and measure the mixed sound.",
      inputSchema: noArgs,
      run: guarded(async () => {
        const e = await events();
        await d.ffmpeg(["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=black:s=320x568:r=24:d=${e.dur}`, "-pix_fmt", "yuv420p", path.join(d.filmDir, "video.mp4")]);
        try {
          const { finalPath } = await d.renderer.finish(d.ctx, d.videoId, { fps: 24, grain: 0 });
          const log = await d.ffmpeg(["-nostats", "-i", finalPath, "-vn", "-af", "ebur128=peak=true", "-f", "null", "-"]);
          const last = (re: RegExp) => [...log.matchAll(re)].at(-1)?.[1] ?? "?";
          return say(`mix ok: ${last(/\bI:\s+(-?[\d.]+) LUFS/g)} LUFS, peak ${last(/Peak:\s+(-?[\d.]+) dBFS/g)} dB, length ${e.dur} s`);
        } finally {
          await rm(path.join(d.filmDir, "video.mp4"), { force: true }); // the silent stand-in must never pass for the film
        }
      }),
    },
    {
      name: "milestone",
      description: `Report progress. name is one of: ${MILESTONES.join(", ")}.`,
      inputSchema: { type: "object", properties: { name: { type: "string", enum: [...MILESTONES] } }, required: ["name"], additionalProperties: false },
      run: guarded(async (a) => {
        if (!(MILESTONES as readonly unknown[]).includes(a.name)) throw new ToolMessage(`name must be one of: ${MILESTONES.join(", ")}.`);
        d.onMilestone?.(a.name as Milestone);
        return say("ok");
      }),
    },
  ];
}
