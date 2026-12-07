import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { frameOf, isWide, type FilmSize } from "@/server/core/film-form";
import { NotProcessedError } from "@/server/core/error-class";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import type { ContainerRunner } from "@/server/providers/renderer/container-runner";
import { openRegular } from "@/server/storage/regular-file";
import { LINE_ID, metaSchema, type FilmText } from "./blender-jobs";
import { RendererUnavailable } from "./blender-renderer";
import { coverTimes } from "./cover-stills";
import { filmDirOf } from "./film-folder";
import type { MangoRequest } from "./jobs";
import { readProblems } from "./read-time";
import { mangoRenderer, type Drawn, type Helper } from "./renderer";
import { spokenCaptions } from "./spoken-captions";
import type { Ffmpeg } from "./tools";

// A browser cartoon film's drawer: a web page like any Mango film, with the app's own page and world put beside the AI's
// film.js. It wraps mangoRenderer, with two differences.
// SECURITY CONTROL: the page, the kit and the library are written by the app before every job, over whatever is there;
// what the film's page says about itself (events.json) is the AI's output and is checked before anything uses it.
// And it is drawn only with a graphics chip: a processor would take hours, so there is no other way to draw it, and a
// drawer that fails is never the film's fault (no paid fix round).

const KIT = path.resolve("engine-kit/mango-world");
const LIBRARY = path.resolve("engine-kit/cartoon-world");
/** The video job is stopped at 45 minutes; a film that would need more than this is not started. */
const MAX_VIDEO_S = 40 * 60;
// shortcut: a guess, not measured: the workers share one chip, so each counts for two thirds. Time real films to tighten it.
const WORKER_GAIN = 2 / 3;
/** Two drawings of a frame are the same at or above this (as for Blender films). */
const SAME_DB = 60;
const MAX_FILE = 512 * 1024;

/** What the page says: sounds, and among them a "line" for each voice start and a "text" for each text (kit/maths.js). */
const pageSchema = z.object({ dur: z.number().finite(), ev: z.array(z.record(z.string(), z.unknown())).max(2000) });

async function readJson(file: string): Promise<unknown> {
  const fh = await openRegular(file);
  try {
    if ((await fh.stat()).size > MAX_FILE) throw new KnownFailure("A file of the film's description is too big.");
    return JSON.parse(await fh.readFile("utf8"));
  } finally {
    await fh.close();
  }
}

/** The app's page and world, written anew. The owner's kept objects come from the film's own copy; ours wins on a name. */
async function lay(filmDir: string): Promise<void> {
  const page = path.join(filmDir, "index.html");
  const world = path.join(filmDir, "world3d");
  // removed first: a link or a folder in the way is taken away, never written through
  for (const f of [page, world]) await rm(f, { recursive: true, force: true });
  await cp(path.join(KIT, "film.html"), page);
  for (const part of ["kit", "places"]) await cp(path.join(KIT, part), path.join(world, part), { recursive: true });
  await cp(path.join(LIBRARY, "models"), path.join(world, "models"), { recursive: true });
  const catalog = JSON.parse(await readFile(path.join(LIBRARY, "catalog.json"), "utf8")) as { objects: object };
  const kept = path.join(filmDir, "kept3d");
  const mine = await readFile(path.join(kept, "catalog.json"), "utf8").then((t) => JSON.parse(t) as object, () => ({}));
  catalog.objects = { ...mine, ...catalog.objects };
  for (const f of await readdir(kept).catch(() => [])) if (f.endsWith(".glb")) await cp(path.join(kept, f), path.join(world, "mine", f));
  await writeFile(path.join(world, "catalog.json"), JSON.stringify(catalog));
}

export function cartoonRenderer(deps: { root: string; helper: Helper | null; ffmpeg: Ffmpeg; runner: ContainerRunner; workerId?: string }) {
  /** Why this computer cannot draw the film now, or null. */
  async function ready(): Promise<string | null> {
    const no = (why: string) => `The browser cartoon world needs the render helper with a graphics chip: ${why}.`;
    if (!deps.helper) return no("the render helper is not set up");
    try {
      const h = await deps.helper.health();
      if (h.missing.length > 0) return no(`the helper is missing ${h.missing.join(", ")}`);
      return h.gpu === "gpu" ? null : no("the helper found no graphics chip");
    } catch {
      return no("the render helper does not answer");
    }
  }
  const mustBeReady = async () => {
    const why = await ready();
    if (why) throw new RendererUnavailable(why);
  };

  // the processor container is never a drawer here
  const noProcessor = { run: async () => { throw new RendererUnavailable("The graphics chip stopped answering. Press retry."); } } as unknown as ContainerRunner;
  const inner = mangoRenderer({ root: deps.root, helper: deps.helper, runner: noProcessor, ...(deps.workerId !== undefined && { workerId: deps.workerId }) });

  /** One job of the helper, asked for only while it still has its graphics chip. */
  async function send(ctx: StageContext, req: MangoRequest): Promise<Drawn> {
    await mustBeReady();
    try {
      return await inner.run(ctx, req);
    } catch (e) {
      if (e instanceof RendererUnavailable) throw e;
      if (e instanceof NotProcessedError) throw new RendererUnavailable(e.message);
      const said = e instanceof KnownFailure ? [e.message, ...((e as { lines?: string[] }).lines ?? [])] : [];
      if (said.some((l) => /WebGL context.*was lost/.test(l))) throw new RendererUnavailable("The graphics chip stopped answering. Press retry. If it happens again, the film may be too heavy for this chip.");
      throw e;
    }
  }

  /** Asks the film what it is, checks the answer, and writes events.json, words3d.json and cues.json from it. */
  async function describe(ctx: StageContext, req: MangoRequest, filmDir: string): Promise<{ dur: number; texts: FilmText[]; lineStarts: number[] }> {
    // the page reads it as it opens: an earlier version's words must not be in it
    await rm(path.join(filmDir, "words3d.json"), { recursive: true, force: true });
    await send(ctx, { ...req, job: { kind: "events" } });
    const wrong = (why: string) => new KnownFailure(`film.js's DUR, EV, LINES or TEXTS are not right: ${why}`.slice(0, 500));
    const said = pageSchema.safeParse(await readJson(path.join(filmDir, "events.json")));
    if (!said.success) throw wrong(said.error.issues[0]!.message);
    const sounds: unknown[] = [];
    const lines: Record<string, unknown> = {};
    const texts: unknown[] = [];
    for (const e of said.data.ev) {
      if (e.type === "line") {
        if (typeof e.id !== "string" || !LINE_ID.test(e.id)) throw wrong("a LINES id may only have small letters, numbers, - and _");
        lines[e.id] = e.t;
      } else if (e.type === "text") texts.push({ id: e.id, text: e.text, style: e.style, t0: e.t, t1: e.t1 });
      else sounds.push(e);
    }
    const meta = metaSchema.safeParse({ dur: said.data.dur, ev: sounds, texts, lines });
    if (!meta.success) throw wrong(meta.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "value"}: ${i.message}`).join("; "));
    const { dur, ev } = meta.data;
    let spoken: Awaited<ReturnType<typeof spokenCaptions>>;
    try {
      spoken = await spokenCaptions(filmDir, dur, meta.data.lines!, "film.js");
    } catch (e) {
      throw new KnownFailure((e as Error).message.slice(0, 500));
    }
    const write = async (name: string, body: unknown) => {
      await rm(path.join(filmDir, name), { recursive: true, force: true });
      await writeFile(path.join(filmDir, name), JSON.stringify(body), { flag: "wx" });
    };
    // The label words are kept too: a film made again in another language starts from them.
    await write("events.json", { dur, ev, lines: meta.data.lines, texts: meta.data.texts.map(({ id, text }) => ({ id, text })) });
    await write("words3d.json", spoken.words);
    await write("cues.json", spoken.cues);
    return { dur, texts: meta.data.texts, lineStarts: Object.values(meta.data.lines ?? {}) };
  }

  /** Before the long drawing: the same frames in two orders must match, and the film must fit in the job's time. */
  async function trial(ctx: StageContext, req: MangoRequest, filmDir: string, dur: number, fps: number, workers: number): Promise<void> {
    const times = [0.1, 0.5, 0.9].map((p) => Math.round(dur * p * 100) / 100);
    const took: number[] = [];
    const draw = async (order: number[]) => {
      const r = await send(ctx, { ...req, job: { kind: "stills", times: order } });
      // the first picture of a job also waits for the page to settle, so it is left out
      took.push(...r.lines.flatMap((l) => /\.jpg (\d+)ms$/.exec(l)?.[1] ?? []).slice(1).map(Number));
    };
    await draw(times);
    const first = path.join(ctx.attemptDir, "first-order");
    await rm(first, { recursive: true, force: true });
    await mkdir(first, { recursive: true });
    for (const t of times) await cp(path.join(filmDir, "stills", `t_${t}.jpg`), path.join(first, `t_${t}.jpg`));
    await draw([...times].reverse());
    const differ: string[] = [];
    for (const t of times) {
      const said = await deps.ffmpeg(["-i", path.join(first, `t_${t}.jpg`), "-i", path.join(filmDir, "stills", `t_${t}.jpg`), "-lavfi", "psnr", "-f", "null", "-"]);
      const db = /average:(inf|[\d.]+)/.exec(said)?.[1];
      if (db === undefined) throw new KnownFailure("The two frames could not be compared.");
      if (db !== "inf" && Number(db) < SAME_DB) differ.push(`t=${t}`);
    }
    await rm(first, { recursive: true, force: true });
    if (differ.length) throw new KnownFailure(`The same frame came out differently: update(t) must not depend on earlier frames, and nothing in film.js (build too) may read the clock or use unseeded random numbers. ${differ.join("; ")}`);
    if (!took.length) return; // no times printed: the job's own limit still holds
    const seconds = (took.reduce((a, b) => a + b, 0) / took.length / 1000) * Math.round(dur * fps) / Math.max(1, workers * WORKER_GAIN);
    if (seconds > MAX_VIDEO_S) throw new KnownFailure(`This film would take about ${Math.round(seconds / 60)} minutes to draw. Simplify the scene.`);
  }

  /** The Reel cover's pictures: moments of the film drawn again without captions, kept in cover-stills/ (any older ones go first). */
  async function coverPictures(ctx: StageContext, req: MangoRequest, filmDir: string, dur: number, lineStarts: number[]): Promise<void> {
    const dir = path.join(filmDir, "cover-stills");
    await rm(dir, { recursive: true, force: true });
    const times = coverTimes(dur, lineStarts);
    const r = await send(ctx, { ...req, job: { kind: "stills", times, clean: true } });
    if (r.code !== 0) throw new Error(r.lines.at(-1) ?? `the pictures job ended with ${r.code}`);
    await mkdir(dir, { recursive: true });
    for (const t of times) await cp(path.join(filmDir, "stills", `t_${t}.jpg`), path.join(dir, `t_${t}.jpg`));
  }

  return {
    ready,
    async where() {
      await mustBeReady();
      return { where: "gpu" as const, reason: "Browser on the graphics chip (helper)" };
    },
    async run(ctx: StageContext, req: MangoRequest): Promise<Drawn> {
      const size = frameOf(req.size as FilmSize);
      if (isWide(req.size as FilmSize) || !(size.width > 0)) throw new KnownFailure("A 3D film is tall (1080x1920 or 720x1280).");
      await mustBeReady();
      const filmDir = await filmDirOf(deps.root, req.videoId);
      await lay(filmDir);
      const { job } = req;
      if (job.kind === "video") await rm(path.join(filmDir, "video.mp4"), { recursive: true, force: true });
      const { dur, texts, lineStarts } = await describe(ctx, req, filmDir);
      const drawn = (files: string[], code = 0, lines: string[] = []): Drawn => ({ where: "gpu", files, code, lines });
      switch (job.kind) {
        case "events":
          return drawn(["events.json"]);
        case "readcheck": {
          const bad = readProblems(texts, dur);
          return drawn([], bad.length ? 1 : 0, bad);
        }
        case "stills":
          return send(ctx, req);
        case "video": {
          await trial(ctx, req, filmDir, dur, job.fps, job.workers);
          const r = await send(ctx, req);
          // a nice-to-have: never a reason to fail the film
          if (r.code === 0) {
            await coverPictures(ctx, req, filmDir, dur, lineStarts).catch(async (e: unknown) => {
              await rm(path.join(filmDir, "cover-stills"), { recursive: true, force: true }).catch(() => undefined);
              ctx.log(`Cover pictures not made: ${(e as Error).message}`.slice(0, 300));
            });
          }
          return r;
        }
      }
    },
    /** Sound and join, exactly as for every film (the sound container). */
    finish: (ctx: StageContext, videoId: string, o: { fps: 24 | 30; grain: number }) =>
      mangoRenderer({ root: deps.root, helper: deps.helper, runner: deps.runner, ...(deps.workerId !== undefined && { workerId: deps.workerId }) }).finish(ctx, videoId, o),
  };
}
