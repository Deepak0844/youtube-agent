import { copyFile, lstat, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { is720, isWide, type FilmSize } from "@/server/core/film-form";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { filmDirOf } from "@/server/mango/film-folder";
import type { MangoRequest } from "@/server/mango/jobs";
import type { Drawn } from "@/server/mango/renderer";
import type { Ffmpeg } from "@/server/mango/tools";
import type { ContainerRunner } from "@/server/providers/renderer/container-runner";
import { openRegular } from "@/server/storage/regular-file";
import { ANIMI_CREDIT, ANIMI_NAME } from "./jobs";
import { runAnimi } from "./runner";

// The stop-motion film's drawer: the toolkit draws every frame in the sound image (tools/film.py), and the app then makes the sound and
// joins it, exactly as for every other film (mix.py, the sound image). It answers the same jobs as the other drawers, so the film's
// checks (length, loudness, black, narration heard, papers) run unchanged.

const sheetSchema = z.object({ name: z.string().regex(ANIMI_NAME), dur: z.number().finite().min(1).max(600) });
const MAX_JSON = 512 * 1024;

async function readJson(file: string): Promise<unknown> {
  const fh = await openRegular(file).catch(() => null);
  if (!fh) return null;
  try {
    if ((await fh.stat()).size > MAX_JSON) throw new KnownFailure("A file of the film's description is too big.");
    return JSON.parse(await fh.readFile("utf8"));
  } catch (e) {
    if (e instanceof KnownFailure) throw e;
    return null;
  } finally {
    await fh.close();
  }
}

export interface AnimiRendererDeps {
  root: string;
  runner: ContainerRunner;
  ffmpeg: Ffmpeg;
  /** Sound and join (the sound image), the same as every film. */
  finish(ctx: StageContext, videoId: string, o: { fps: 24 | 30; grain: number }): Promise<{ finalPath: string; mixPath: string }>;
  workerId?: string;
}

export function animiRenderer(deps: AnimiRendererDeps) {
  async function sheet(filmDir: string): Promise<z.infer<typeof sheetSchema>> {
    const s = sheetSchema.safeParse(await readJson(path.join(filmDir, "sound.json")));
    if (!s.success) throw new KnownFailure("film/sound.json must hold the film's name and its length in seconds (dur): run the animi tool init first.");
    return s.data;
  }

  return {
    async run(ctx: StageContext, req: MangoRequest): Promise<Drawn> {
      const filmDir = await filmDirOf(deps.root, req.videoId);
      const drawn = (files: string[], code = 0, lines: string[] = []): Drawn => ({ where: "cpu", files, code, lines });
      const { job } = req;
      switch (job.kind) {
        case "events": {
          const { dur } = await sheet(filmDir);
          // The voice is put in place again from the sound sheet as it is NOW: an edit made after the AI's last tool run must not leave
          // the picture, the subtitles and the sound on different starts.
          await runAnimi(ctx, { runner: deps.runner, filmDir, job: { tool: "voice" }, ...(deps.workerId !== undefined && { workerId: deps.workerId }) });
          // audio/lines.json and audio/subs.json are made by the voice step of the toolkit run (every line needs its start second)
          const starts = await readJson(path.join(filmDir, "audio", "lines.json"));
          const lines = z.record(z.string(), z.number().finite().min(0).max(600)).safeParse(starts);
          if (!lines.success) throw new KnownFailure("Run the animi tool lint or board once the narration in film/sound.json has its start seconds (t): the app cannot tell where each voice starts.");
          await rm(path.join(filmDir, "events.json"), { force: true });
          await writeFile(path.join(filmDir, "events.json"), JSON.stringify({ dur, ev: [], lines: lines.data }), { flag: "wx" });
          const subs = await readJson(path.join(filmDir, "audio", "subs.json"));
          if (subs !== null) {
            await rm(path.join(filmDir, "cues.json"), { force: true });
            await writeFile(path.join(filmDir, "cues.json"), JSON.stringify(subs), { flag: "wx" });
          }
          return drawn(["events.json"]);
        }
        case "readcheck":
          return drawn([]); // the toolkit's own checks (subtitles, shots) run inside the render
        case "stills": {
          const dir = path.join(filmDir, "stills");
          await mkdir(dir, { recursive: true });
          const files: string[] = [];
          for (const t of job.times) {
            const file = `t_${t}.jpg`;
            await deps.ffmpeg(["-y", "-v", "error", "-ss", String(t), "-i", path.join(filmDir, "video.mp4"), "-frames:v", "1", "-q:v", "3", path.join(dir, file)]);
            files.push(`stills/${file}`);
          }
          return drawn(files);
        }
        case "video": {
          const { name } = await sheet(filmDir);
          const out = path.join(filmDir, "out", `${name}.mp4`);
          // an older picture must never stand in for this one, whatever happens next
          for (const old of [out, path.join(filmDir, "video.mp4")]) await rm(old, { force: true });
          const r = await runAnimi(ctx, { runner: deps.runner, filmDir, job: { tool: "render" }, ...(deps.workerId !== undefined && { workerId: deps.workerId }) });
          const to = path.join(filmDir, "video.mp4");
          // A film with pictures missing is only a draft: no official file is made. The AI is told what the toolkit said.
          if (!(await lstat(out).catch(() => null))?.isFile()) throw new KnownFailure(`The toolkit made no film (out/${name}.mp4): it may still be a draft with pictures missing. It said: ${r.tail.slice(-6).join(" | ")}`.slice(0, 900));
          // The licence's credit line goes on every film, whatever the AI wrote: the app adds it, never the AI.
          const credited = path.join(filmDir, "out", "credited.mp4");
          await rm(credited, { force: true });
          await runAnimi(ctx, { runner: deps.runner, filmDir, job: { tool: "credit", text: ANIMI_CREDIT }, ...(deps.workerId !== undefined && { workerId: deps.workerId }) });
          await copyFile(credited, to).catch(() => {
            throw new KnownFailure("The credit line could not be added to the film.");
          });
          // The toolkit draws 1080x1920 or 1920x1080 whatever the brief asks: a film of another shape is the AI's to fix (init --size).
          // A 720p brief is drawn at 1080p and scaled down here, before the sound is joined.
          const small = is720(req.size as FilmSize);
          const want = small ? (isWide(req.size as FilmSize) ? "1920x1080" : "1080x1920") : req.size;
          const shown = await deps.ffmpeg(["-i", to, "-frames:v", "1", "-f", "null", "-"]);
          const got = /Video:.*?, (\d{3,4})x(\d{3,4})/.exec(shown);
          if (got && `${got[1]}x${got[2]}` !== want) {
            const wide = Number(want.split("x")[0]) > Number(want.split("x")[1]);
            throw new KnownFailure(`The film is ${got[1]}x${got[2]} but the brief is ${want}: run the animi tool init again with size ${wide ? "landscape" : "portrait"} (never square), then render again.`);
          }
          if (small) {
            const scaled = path.join(filmDir, "out", "scaled.mp4");
            await rm(scaled, { force: true });
            await deps.ffmpeg(["-y", "-v", "error", "-i", to, "-vf", `scale=${req.size.replace("x", ":")}:flags=lanczos`, "-c:v", "libx264", "-crf", "16", "-preset", "medium", "-pix_fmt", "yuv420p", "-c:a", "copy", scaled]);
            await copyFile(scaled, to).catch(() => { throw new KnownFailure("The film could not be scaled down to 720p."); });
          }
          return drawn(["video.mp4"], 0, r.tail);
        }
      }
    },
    finish: deps.finish,
  };
}
