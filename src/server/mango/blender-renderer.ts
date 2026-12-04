import { lstat, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { NotProcessedError } from "@/server/core/error-class";
import { redactLine } from "@/server/core/log-redact";
import { KnownFailure } from "@/server/core/paid-call";
import { istTime } from "@/server/engine/limit";
import type { StageContext } from "@/server/core/stage-handler";
import type { ContainerRunner } from "@/server/providers/renderer/container-runner";
import { openRegular } from "@/server/storage/regular-file";
import { BATCH_FRAMES, BLENDER_FPS, BLENDER_SIZES, MAX_FRAMES, metaSchema, type BlenderJob, type BlenderSize } from "./blender-jobs";
import { filmDirOf } from "./film-folder";
import type { MangoRequest } from "./jobs";
import { readProblems } from "./read-time";
import type { Drawn, Helper } from "./renderer";
import { mixAndJoin } from "./sound";

// A 3D film's renderer, with the same face as the web page films' one (renderer.ts), so the film steps, the AI's tools
// and the final checks use it unchanged. Their four jobs become the helper's Blender jobs.
// SECURITY CONTROL: Blender runs only on the Mac helper, inside its sandbox. There is no other way to draw a 3D film:
// the container runner here only mixes sound.

/** The Mac cannot draw right now. Not a fault of the film, so no AI fix round is spent on it: the owner runs it again. */
export class RendererUnavailable extends NotProcessedError {
  constructor(message: string) {
    super(message);
    this.name = "RendererUnavailable";
  }
}

const MAX_RENDER_S = 3 * 3600;
const textsSchema = metaSchema.shape.texts;
const eventsSchema = z.object({ dur: z.number().positive().max(600) });

async function readJson(file: string): Promise<unknown> {
  const fh = await openRegular(file);
  try {
    if ((await fh.stat()).size > 512 * 1024) throw new KnownFailure("A file of the film's description is too big.");
    return JSON.parse(await fh.readFile("utf8"));
  } finally {
    await fh.close();
  }
}
const isFile = async (file: string) => (await lstat(file).catch(() => null))?.isFile() === true;

export function blenderRenderer(deps: { root: string; helper: Helper | null; runner: ContainerRunner; workerId?: string; now?(): number }) {
  const now = deps.now ?? (() => Date.now());

  /** Why the Mac cannot draw 3D now, or null. */
  async function ready(): Promise<string | null> {
    const no = (why: string) => `3D films need the Mac render helper with Blender: ${why}.`;
    if (!deps.helper) return no("the render helper is not set up");
    try {
      const b = (await deps.helper.health()).blender;
      return b?.ok ? null : no(b?.reason || "the helper is an older one (run npm run helper:install again)");
    } catch {
      return no("the render helper does not answer");
    }
  }

  /** One helper job. Returns what it said; throws in words for the owner or, for a fault in the film, for the AI. */
  async function send(ctx: StageContext, videoId: string, job: BlenderJob, onLine?: (line: string) => void, size: BlenderSize = "1080x1920"): Promise<string[]> {
    const lines: string[] = [];
    const filmSaid: string[] = [];
    let end: Awaited<ReturnType<Helper["run"]>>;
    try {
      end = await deps.helper!.run({ videoId, size, job }, (e) => {
        if (e.t !== "line") return;
        const s = redactLine(e.s).slice(0, 400);
        ctx.log(`draw: ${s}`);
        lines.push(s);
        if (lines.length > 60) lines.shift();
        if (s.startsWith("FILM ERROR:") || s.startsWith("film.py") || s.startsWith('Caption "')) filmSaid.push(s);
        onLine?.(s);
      }, ctx.signal);
    } catch (e) {
      if (ctx.signal.aborted) throw ctx.signal.reason ?? new Error("drawing aborted");
      if (e instanceof KnownFailure && !(e instanceof NotProcessedError)) throw e;
      throw new RendererUnavailable("The render helper stopped. Press retry.");
    }
    if (ctx.signal.aborted) throw ctx.signal.reason ?? new Error("drawing aborted");
    if (end.timedOut) throw new KnownFailure("Blender took too long and was stopped. Make the scene lighter.");
    if (end.error) {
      if (/^3D is not available|free disk space|could not run the job|does not know this job/.test(end.error)) throw new RendererUnavailable(end.error);
      throw new KnownFailure(end.error);
    }
    if (end.code !== 0) throw new KnownFailure(`Blender could not draw the film: ${(filmSaid.length ? filmSaid.slice(0, 4) : lines.slice(-3)).join(" | ")}`.slice(0, 900));
    return lines;
  }

  /** Asks the film what it is (this also draws its caption pictures anew). */
  async function describe(ctx: StageContext, videoId: string, filmDir: string, size: BlenderSize): Promise<{ dur: number; bad: string[] }> {
    await send(ctx, videoId, { kind: "b_meta" }, undefined, size);
    const { dur } = eventsSchema.parse(await readJson(path.join(filmDir, "events.json")));
    const texts = textsSchema.parse(await readJson(path.join(filmDir, "texts3d.json")));
    return { dur, bad: readProblems(texts, dur) };
  }

  async function video(ctx: StageContext, videoId: string, filmDir: string, size: BlenderSize): Promise<void> {
    await rm(path.join(filmDir, "video.mp4"), { recursive: true, force: true });
    // Everything cheap that can fail is checked before the long render.
    const { dur, bad } = await describe(ctx, videoId, filmDir, size);
    if (bad.length) throw new KnownFailure(`reading time: ${bad.slice(0, 10).join("; ")}`.slice(0, 900));
    const times = [0.1, 0.5, 0.9].map((p) => Math.round(dur * p * 100) / 100);
    const differ = (await send(ctx, videoId, { kind: "b_same", times }, undefined, size)).filter((l) => l.startsWith("BAD "));
    if (differ.length) throw new KnownFailure(`The same frame came out differently: update(t) must not depend on earlier frames. ${differ.join("; ")}`.slice(0, 900));

    const total = Math.min(MAX_FRAMES, Math.max(1, Math.round(dur * BLENDER_FPS)));
    let done = 0;
    let judged = false;
    // "Ready at" comes from this render's own frame times: a heavy scene and a light one differ many times over.
    const began = now();
    let fresh = 0;
    const tell = () => {
      const t = now();
      const left = fresh >= 10 ? ((t - began) / fresh) * (total - done) : null;
      ctx.progress?.(Math.min(99, Math.floor((100 * done) / total)), left === null ? undefined : `ready around ${istTime(new Date(t + left), new Date(t))} IST`);
    };
    for (let from = 1; from <= total; from += BATCH_FRAMES) {
      const to = Math.min(from + BATCH_FRAMES - 1, total);
      const started = now();
      let drawn = 0;
      await send(ctx, videoId, { kind: "b_frames", from, to, total }, (line) => {
        const kept = /^frames \d+-\d+: (\d+) already drawn$/.exec(line);
        if (kept) {
          done += Number(kept[1]);
          tell();
        } else if (line.startsWith("@@ frame ")) {
          drawn++;
          fresh++;
          done++;
          tell();
        }
      }, size);
      if (!judged && drawn > 0) {
        judged = true;
        const seconds = ((now() - started) / 1000 / drawn) * total;
        if (seconds > MAX_RENDER_S) throw new KnownFailure(`This film would take about ${(seconds / 3600).toFixed(1)} hours to render. Simplify the scene.`);
      }
    }
    await send(ctx, videoId, { kind: "b_encode", total }, undefined, size);
    ctx.progress?.(100);
  }

  return {
    ready,
    /** One built object alone: its model file, picture and facts land in <film>/objects3d/. */
    async object(ctx: StageContext, videoId: string, name: string): Promise<void> {
      const why = await ready();
      if (why) throw new RendererUnavailable(why);
      await filmDirOf(deps.root, videoId);
      await send(ctx, videoId, { kind: "b_object", name });
    },
    async where() {
      const why = await ready();
      if (why) throw new RendererUnavailable(why);
      return { where: "gpu" as const, reason: "Blender on the Mac (helper)" };
    },
    async run(ctx: StageContext, req: MangoRequest): Promise<Drawn> {
      const size = BLENDER_SIZES.find((s) => s === req.size);
      if (!size) throw new KnownFailure("A 3D film is tall (1080x1920 or 720x1280).");
      const { job } = req;
      if (job.kind === "video" && job.fps !== BLENDER_FPS) throw new KnownFailure(`A 3D film runs at ${BLENDER_FPS} frames a second.`);
      const why = await ready();
      if (why) throw new RendererUnavailable(why);
      const filmDir = await filmDirOf(deps.root, req.videoId);
      const drawn = (files: string[], code = 0, lines: string[] = []): Drawn => ({ where: "gpu", files, code, lines });
      switch (job.kind) {
        case "events":
          await describe(ctx, req.videoId, filmDir, size);
          return drawn(["events.json"]);
        case "readcheck": {
          const { bad } = await describe(ctx, req.videoId, filmDir, size);
          return drawn([], bad.length ? 1 : 0, bad);
        }
        case "stills": {
          await rm(path.join(filmDir, "stills"), { recursive: true, force: true }); // nothing from an earlier try may pass for this one's
          await describe(ctx, req.videoId, filmDir, size);
          await send(ctx, req.videoId, { kind: "b_stills", times: job.times }, undefined, size);
          const files: string[] = [];
          for (const t of job.times) if (await isFile(path.join(filmDir, "stills", `t_${t}.jpg`))) files.push(`stills/t_${t}.jpg`);
          return drawn(files);
        }
        case "video":
          await video(ctx, req.videoId, filmDir, size);
          return drawn(["video.mp4"]);
      }
    },
    /** Sound and join, exactly as for a web page film (the sound container). */
    async finish(ctx: StageContext, videoId: string, o: { fps: 24 | 30; grain: number }): Promise<{ finalPath: string; mixPath: string }> {
      return mixAndJoin(ctx, { runner: deps.runner, filmDir: await filmDirOf(deps.root, videoId), ...o, ...(deps.workerId !== undefined && { workerId: deps.workerId }) });
    },
    /** Removes the drawn frames. Called once the film is done; a failure never fails the film. */
    async clean(ctx: StageContext, videoId: string): Promise<void> {
      try {
        if (deps.helper) await send(ctx, videoId, { kind: "b_clean" });
      } catch (e) {
        ctx.log(`the drawn frames were not removed: ${e instanceof Error ? e.message.slice(0, 200) : "unknown error"}`);
      }
    },
  };
}
