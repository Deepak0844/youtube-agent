import { copyFile, cp, lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type pg from "pg";
import { boxDir } from "@/server/box/box";
import { selectBox } from "@/server/box/client";
import type { Box } from "@/server/box/plan";
import { modelTools } from "@/server/box/model-tools";
import { boxTools } from "@/server/box/tools";
import { modelCache } from "@/server/models/cache";
import type { SourceDeps } from "@/server/models/sources";
import { vaultModelSources } from "@/server/models/vault-sources";
import { loadSubject } from "@/server/models/subject";
import { subjectProblem } from "@/server/models/subject-check";
import { placeSubject } from "./subject-place";
import { anythingRenderer, kitVersionOf } from "./anything-renderer";
import { checkAssets, rememberHosts } from "./credits";
import { ANYTHING_SYNC } from "./sync";
import { filmStyle, frameOf, type FilmStyle, is3d, isBlender, isCartoonWorld, isOpen3d, isWide } from "@/server/core/film-form";
import { createFilmProgress, filmRenderer } from "@/server/core/film-view";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { loadFilm, recordLiveSpend, saveFilmState, type FilmRow } from "@/server/db/films";
import { loadKeyring } from "@/server/db/master-key";
import { loadInrRate } from "@/server/db/system-settings";
import { loadWatermarkForVideo } from "@/server/db/watermark";
import { noLinks, safeWorkPath } from "@/server/engine/mcp/work-paths";
import type { McpTool } from "@/server/engine/mcp/protocol";
import { runEngine, type EngineDeps } from "@/server/engine/run";
import { findOpenCode } from "@/server/engine/opencode";
import { researchTools } from "@/server/engine/mcp/research-tools";
import { createWebTools } from "@/server/llm/web-tools";
import { engineFor } from "@/server/core/engine-config";
import { defaultEngineRoot, type Workspace } from "@/server/engine/workspace";
import { selectRunner } from "@/server/providers/renderer/container-runner";
import type { Transcriber } from "@/server/providers/stt/voicestudio-stt";
import { runChild, type ChildRegistry } from "@/server/render/child";
import { snapshotKept } from "@/server/storage/model-library";
import { openRegular } from "@/server/storage/regular-file";
import { loadVideo, videoMoneyScopes, type StageDeps } from "@/worker/stages/deps";
import { mangoBlocking } from "@/worker/stages/qa";
import { createTranscriberFor } from "@/worker/stages/stt-for";
import { animiRenderer } from "@/server/animi/renderer";
import { animiSeeds } from "@/server/animi/seeds";
import { imageTools, type ImageToolDeps } from "@/server/animi/image-tool";
import { ANIMI_CREDIT, isAnimiStyle, type AnimiStyleId } from "@/server/animi/jobs";
import { type PuppetImageProvider } from "@/server/animi/puppet-image";
import { puppetFor, puppetSpent } from "@/server/animi/puppet-for";
import { createTurns } from "@/server/animi/queue";
import { animiTools, SYNC as ANIMI_SYNC } from "@/server/animi/tools";
import { blenderRenderer } from "./blender-renderer";
import { cartoonRenderer } from "./cartoon-renderer";
import { createMeter, noRoomToReload, overLimit } from "./budget";
import { kitBypass, lineTimes, lookTimes } from "./review";
import { renderAndCheck } from "./check";
import { fontTool } from "./fonts";
import { helperFromEnv, mangoRenderer, stillTime, SUBJECT_REPORT } from "./renderer";
import { seedsFor } from "./seeds";
import type { FilmDeps, FilmState } from "./steps";
import { syncFilm } from "./sync";
import { buildsObjects, ffmpegRunner, filmTools, type FilmToolDeps } from "./tools";
import { stampWatermark } from "./watermark";
import { castDir, castProblems, restoreCast } from "./cast";
import { copyKept, retimeFilm, writeSeedFiles } from "./version";
import { parseLines, voiceFilm, type FilmLine } from "./voice";

// Everything the film steps (steps.ts) touch, wired to the real app: the AI runs with their rupee stop, the voice, the
// renderers, the work folder and the saved progress. One of these is built for each run of a film stage.

/** How often a running film's spend is written down. A crash can lose at most this much of it. */
const SPEND_EVERY_MS = 2000;

/** A stop-motion film: the most pictures it may make, and the most it may spend on them whatever the owner approves. */
const PICTURES = { max: 40, capMicroUsd: 10_000_000 };

/**
 * The owner's approval of picture money is the budget they typed on the form: a picture that fits inside it is approved, one that
 * would pass it is refused (the AI then finishes with what it has). No budget on the film = no approval.
 */
export const approveBudget = (budgetInr: number | undefined, rate: number): ImageToolDeps["approve"] => async (need) => {
  const limit = budgetInr === undefined ? 0 : Math.floor((budgetInr / rate) * 1_000_000);
  return need.totalAfterMicroUsd <= limit ? limit : 0;
};

/** What only the Blender renderer has beyond drawing: clearing the drawn frames and drawing one object. Both 3D renderers can say whether they can draw now. */
type ThreeDExtras = Pick<ReturnType<typeof blenderRenderer>, "ready" | "clean" | "object">;

export interface FilmWiringArgs {
  /** Tests only: the free-form look's box. */
  box?: Box;
  /** Tests only: where find_model and get_model look and download (default: the fixed hosts through safeFetch, the vault's Sketchfab key). */
  modelSources?: SourceDeps;
  db: pg.Pool;
  ctx: StageContext;
  /** The storage root. */
  root: string;
  /** The film's row. Its `state` object is the one the film steps are run on. */
  film: FilmRow;
  stage: StageDeps;
  /** Once the plan is approved: the only narration that may be voiced or heard. */
  approvedLines?: readonly FilmLine[];
  childRegistry?: ChildRegistry;
  /** Tests only: a stand-in Claude (`command`), another work folder root, renderer or listener. */
  engine?: Partial<EngineDeps>;
  renderer?: FilmToolDeps["renderer"] & Parameters<typeof renderAndCheck>[0]["renderer"] & Partial<ThreeDExtras>;
  transcriber?: Transcriber;
  /** A stop-motion film only. The picture maker (default: the owner's OpenAI key and the registry price) and the owner's answer to "may it spend more?" (default: no). */
  animi?: { maker?: PuppetImageProvider; approve?: ImageToolDeps["approve"] };
}

/**
 * The length the film's own check holds the film to. A language version's length is set by its voice, not its drawing: Tamil
 * runs about a third longer than English, so the main film's length is widened by 1.6 each way instead of failing every one.
 */
export const lengthAsked = (brief: { seconds: [number, number]; source?: unknown }): [number, number] => (brief.source ? [Math.floor(brief.seconds[0] / 1.6), Math.ceil(brief.seconds[1] * 1.6)] : brief.seconds);

export interface FilmWiring extends FilmDeps {
  /** A 3D film only: makes the model file of film/obj_<name>.py into <filmDir>/objects3d. */
  object?(name: string): Promise<void>;
  filmDir: string;
  workDir: string;
  /** Where the finished film and its papers are put. */
  outDir: string;
  /** The work folder lives in scratch space: after a restart, what was drawn comes back from the film folder. */
  restoreWork(): Promise<void>;
}

export async function filmDeps(a: FilmWiringArgs): Promise<FilmWiring> {
  const { db, ctx, root, film } = a;
  const { videoId, state, brief } = film;
  if (!ctx.config.engine.enabled) throw new KnownFailure("The new engine is switched off in Settings.");
  // The id names a folder of the kit: only a listed one is ever used, checked before anything is spent.
  const animi = isAnimiStyle(brief.style);
  const style = animi ? brief.style : filmStyle(brief.style)?.id;
  if (!style) throw new KnownFailure("This film's style is not one the app has.");
  if (animi && brief.lang !== "en") throw new KnownFailure("Stop-motion films are English only for now.");
  const blender = isBlender(style);
  const cartoon = isCartoonWorld(style);
  const three = is3d(style);
  const open = isOpen3d(style);
  if ((three || open) && isWide(brief.size)) throw new KnownFailure("A 3D film is tall (1080x1920 or 720x1280).");
  const save = async (s: FilmState) => {
    const wasDone = cleared;
    await saveFilmState(db, ctx.claim, videoId, s);
    // The frames are kept until the film is done: a fix that changes only the sound draws nothing again.
    if (!wasDone && extras && s.finalPath && s.done.includes("render")) {
      cleared = true;
      await extras.clean(ctx, videoId);
    }
  };
  let cleared = film.state.done.includes("render");
  let extras: ThreeDExtras | null = null;
  // A run that never saved its end (the worker died) left its spend only in the live figure: it is put on the film's
  // record before anything else runs, so the limit and the report both hold it.
  const lost = film.liveUsd - state.spentUsd;
  if (lost > 1e-6) {
    state.rows.push({ step: "stopped run", minutes: 0, turns: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: lost });
    state.spentUsd = film.liveUsd;
    await save(state);
  }

  const rate = await loadInrRate(db);
  const engineRoot = a.engine?.root ?? defaultEngineRoot();
  const workDir = path.join(engineRoot, "videos", videoId, "engine", "work");
  const filmDir = path.join(root, "videos", videoId, "mango");
  const outDir = path.join(root, "videos", videoId, "mango-out");
  const reviewDir = path.join(root, "videos", videoId, "mango-review");
  for (const d of [filmDir, outDir]) await mkdir(d, { recursive: true });
  // Before any AI run: what the film can see of the owner's kept objects is fixed here, once.
  // A language version first takes the models its main film used, so that it sees the same library the main film did.
  const sourceDir = film.sourceVideoId ? path.join(root, "videos", film.sourceVideoId, "mango") : null;
  if (three) {
    if (sourceDir) await copyKept(sourceDir, filmDir);
    await snapshotKept(root, filmDir);
  }
  const run = (spec: Parameters<typeof runChild>[0]) => runChild(spec, { registry: a.childRegistry });
  // Only the long "make the film" step has a bar; research and plan cannot be measured, so it shows none.
  const progress = createFilmProgress((percent, note) => (ctx.stage.name === "render" || ctx.stage.name === "look" ? ctx.progress?.(percent, note) : undefined));
  const pieces = () => ({ root, helper: helperFromEnv(process.env), runner: selectRunner(process.env, { storageRoot: root, docker: { runChild: run } }) });
  const ffmpeg = ffmpegRunner(ctx);
  const sync = open ? ANYTHING_SYNC : animi ? ANIMI_SYNC : undefined;
  const box = open ? (a.box ?? selectBox(process.env, root)) : null;
  /** Makes the box folder and starts the box; a reason comes back as one sentence. */
  const startBox = async (): Promise<string | null> => {
    await mkdir(boxDir(root, videoId), { recursive: true });
    try {
      await box!.start(videoId, ctx.signal);
      return null;
    } catch (e) {
      ctx.signal.throwIfAborted();
      return e instanceof Error ? e.message.slice(0, 400) : "The box could not start.";
    }
  };
  if (box) {
    // Asked before anything: a film that cannot have its terminal must not use the AI or the voice first.
    const why = await startBox();
    if (why) throw new KnownFailure(why);
    await box.stop(videoId);
  }
  const kitVersion = open ? kitVersionOf(film.state, film.sourceVideoId ? ((await loadFilm(db, film.sourceVideoId))?.state ?? null) : null) : 1;
  // Kit 2 main films only: the owner's subject pick (a language version uses its main film's drawing).
  const subject = open && kitVersion === 2 && !film.sourceVideoId ? await loadSubject(db, videoId) : null;
  // Kit 2 films get real models through the app. The key is read per download and never leaves this process.
  const modelSources: SourceDeps = a.modelSources ?? vaultModelSources(db);
  const drawer = a.renderer ?? (animi ? animiRenderer({ root, runner: pieces().runner, ffmpeg, finish: (c, v, o) => mangoRenderer(pieces()).finish(c, v, o) }) : blender ? blenderRenderer(pieces()) : cartoon ? cartoonRenderer({ ...pieces(), ffmpeg }) : open ? anythingRenderer({ ...pieces(), kitVersion }) : mangoRenderer(pieces()));
  if (three) {
    const both = drawer as unknown as ThreeDExtras;
    // Asked before anything: a film that cannot be drawn must not use the AI or the voice first.
    const why = await both.ready();
    if (why) throw new KnownFailure(why);
    // The browser world keeps no drawn frames to clear and makes no model files.
    if (blender) extras = both;
  }
  const renderer = filmRenderer(drawer, progress) as NonNullable<FilmWiringArgs["renderer"]>;
  const transcriber = async () => a.transcriber ?? (await createTranscriberFor(db, () => loadKeyring())({ ctx, root, budgetScopes: async () => videoMoneyScopes(db, await loadVideo(db, ctx)) }));
  const speak = async (lines: FilmLine[]) => {
    const video = await loadVideo(db, ctx);
    const choice = await a.stage.voiceFor({ lang: brief.lang, format: video.format, kind: "mango", budgetScopes: await videoMoneyScopes(db, video), ...(brief.voice && { override: { provider: "voicestudio", voice: brief.voice } }) });
    return voiceFilm(ctx, a.stage, { lines, lang: brief.lang, filmDir, choice, transcriber: await transcriber(), ...(brief.slowerPct && { slowerPct: brief.slowerPct }), onLine: (i) => {
      ctx.log(`voice: line ${i + 1} of ${lines.length}`);
      progress.voice(i, lines.length);
    } });
  };

  const restoreWork = async () => {
    if ((await lstat(path.join(workDir, "film")).catch(() => null))?.isDirectory()) return;
    const listed = await readFile(path.join(filmDir, ".synced.json"), "utf8").then((t) => JSON.parse(t) as string[], () => []);
    for (const rel of listed) {
      const to = safeWorkPath(path.join(workDir, "film"), rel);
      if (!to) continue;
      await mkdir(path.dirname(to), { recursive: true });
      await cp(path.join(filmDir, rel), to);
    }
  };
  const readWork = async (rel: string): Promise<string | null> => {
    if (rel.startsWith("film/") && state.session) await restoreWork();
    const full = safeWorkPath(workDir, rel);
    if (!full) return null;
    await noLinks(workDir, full);
    const fh = await openRegular(full).catch(() => null);
    if (!fh) return null;
    try {
      return (await fh.stat()).size > 1024 * 1024 ? null : await fh.readFile("utf8");
    } finally {
      await fh.close();
    }
  };

  /** When each line starts, as the film itself says now; empty when it cannot say. */
  const lineStarts = async (): Promise<Record<string, number>> => {
    try {
      await renderer.run(ctx, { videoId, size: brief.size, job: { kind: "events" } });
      return (JSON.parse(await readFile(path.join(filmDir, "events.json"), "utf8")) as { lines?: Record<string, number> }).lines ?? {};
    } catch (e) {
      ctx.signal.throwIfAborted();
      ctx.log(`line times not read: ${e instanceof Error ? e.message.slice(0, 200) : "unknown error"}`);
      return {};
    }
  };

  return {
    ...(open && { kit: kitVersion }),
    ...(subject && { subject }),
    ...(subject?.status === "chosen" && {
      /** The app's own check that the drawing used the picked model: stills across the voice, and what the page said of each. */
      async subjectCheck() {
        await restoreWork();
        await syncFilm(workDir, filmDir, sync);
        const total = Object.values(state.voice?.durations ?? {}).reduce((x, y) => x + y, 0);
        const n = Math.min(24, Math.max(6, Math.ceil(total / 5)));
        const times = Array.from({ length: n }, (_, i) => stillTime((total * (i + 0.5)) / n));
        // Always in the processor container: the helper on this computer runs its own copy of the stills tool, which may be
        // older than the app's and write no report (proof film 6b2d8fe3 failed this way).
        await (a.renderer ?? anythingRenderer({ ...pieces(), helper: null, kitVersion })).run(ctx, { videoId, size: brief.size, job: { kind: "stills", times } });
        const file = path.join(filmDir, "stills", SUBJECT_REPORT);
        const report = await readFile(file, "utf8").then((t) => JSON.parse(t) as unknown, () => null);
        await rm(file, { force: true });
        return subjectProblem(report);
      },
    }),
    filmDir,
    workDir,
    outDir,
    restoreWork,
    readWork,
    ...(blender && { object: (name: string) => extras!.object(ctx, videoId, name) }),
    save,
    voice: speak,
    seed: film.seed,
    async useSeed() {
      if (!film.seed) throw new KnownFailure("This language film has no plan to start from.");
      await writeSeedFiles(workDir, film.seed);
    },
    async retime(durations) {
      const main = film.sourceVideoId ? await loadFilm(db, film.sourceVideoId) : null;
      if (!film.seed || !sourceDir || !main?.state.voice) throw new KnownFailure("The main film's voice is not saved, so this film cannot follow its timing.");
      await restoreWork();
      await retimeFilm({ sourceDir, workDir, filmDir, seed: film.seed, sourceDurations: main.state.voice.durations, durations, open });
    },
    async frames(times) {
      if (!three && !open) throw new KnownFailure("The app has no sample-frame step.");
      await restoreWork();
      await syncFilm(workDir, filmDir, sync);
      let shown = times;
      if (cartoon && state.voice) {
        const starts = await lineStarts();
        shown = lookTimes(times, lineTimes(starts, state.voice.durations));
      }
      const drawn = await renderer.run(ctx, { videoId, size: brief.size, job: { kind: "stills", times: shown.map(stillTime) } });
      // By time, not by name: "t_3.5" sorts after "t_27.5".
      const at = (f: string) => Number(/t_([\d.]+)\.jpg$/.exec(f)?.[1] ?? 0);
      drawn.files.sort((x, y) => at(x) - at(y));
      const review = path.join(outDir, "review");
      await rm(review, { recursive: true, force: true });
      await mkdir(review, { recursive: true });
      const files: string[] = [];
      for (const f of drawn.files) {
        await copyFile(path.join(filmDir, f), path.join(review, path.basename(f)));
        files.push(`review/${path.basename(f)}`);
      }
      return files;
    },
    /** Anything in 3D: the page's own text, read after the film's files are synced. Any trouble means "not checked". */
    ...(open && {
      async kitBypass() {
        try {
          await restoreWork();
          await syncFilm(workDir, filmDir, sync);
          const skip = new Set(["app", "assets", "models", "node_modules", "voice", "fonts", "stills", "out"]);
          const files: string[] = [];
          const walk = async (dir: string): Promise<void> => {
            for (const e of await readdir(dir, { withFileTypes: true })) {
              if (e.isDirectory()) {
                if (!skip.has(e.name.toLowerCase())) await walk(path.join(dir, e.name));
              } else if (e.isFile() && /\.(?:js|html)$/.test(e.name)) {
                files.push(path.join(dir, e.name));
              }
            }
          };
          await walk(filmDir);
          return kitBypass(await Promise.all(files.map((f) => readFile(f, "utf8"))));
        } catch (e) {
          // A disk or sync fault is no fault of the page: it must not buy a redraw.
          ctx.signal.throwIfAborted();
          ctx.log(`The kit check did not run: ${e instanceof Error ? e.message.slice(0, 300) : "unknown error"}`);
          return null;
        }
      },
    }),
    async reviewSheet(durations, only) {
      if (!cartoon && !open) return false;
      try {
      await restoreWork();
      await syncFilm(workDir, filmDir, sync);
      const starts = await lineStarts();
      const text = new Map((a.approvedLines ?? parseLines((await readWork("film/lines.json")) ?? "[]")).map((l) => [l.id, l.text]));
      const shown = lineTimes(starts, durations).filter((x) => !only || only.includes(x.id));
      if (!shown.length) return false;
      await rm(reviewDir, { recursive: true, force: true });
      await mkdir(reviewDir, { recursive: true });
      const small = await mkdtemp(path.join(ctx.attemptDir, "review-"));
      try {
        // The renderer draws at most 24 stills a job, so each batch is made small before the next one is drawn.
        for (let from = 0; from < shown.length; from += 24) {
          const batch = shown.slice(from, from + 24);
          const drawn = await renderer.run(ctx, { videoId, size: brief.size, job: { kind: "stills", times: batch.map((x) => stillTime(x.t)) } });
          for (const [i, x] of batch.entries()) {
            const file = drawn.files.find((f) => f === `stills/t_${stillTime(x.t)}.jpg`);
            if (!file) throw new KnownFailure(`No frame was made for t=${x.t}s.`);
            await ffmpeg(["-y", "-v", "error", "-i", path.join(filmDir, file), "-vf", "scale=360:-2", "-q:v", "4", path.join(small, `f_${String(from + i).padStart(3, "0")}.jpg`)]);
          }
        }
        // 24 pictures a sheet, 4 across: two lines a row, each line's two pictures side by side.
        for (let n = 0; n * 24 < shown.length; n++) {
          const rows = Math.ceil(Math.min(24, shown.length - n * 24) / 4);
          await ffmpeg(["-y", "-v", "error", "-framerate", "1", "-start_number", String(n * 24), "-i", path.join(small, "f_%03d.jpg"), "-vf", `tile=4x${rows}:padding=8:color=red`, "-frames:v", "1", "-q:v", "4", path.join(reviewDir, `sheet-${n + 1}.jpg`)]);
        }
      } finally {
        await rm(small, { recursive: true, force: true });
      }
      const ids = [...new Set(shown.map((x) => x.id))];
      await writeFile(path.join(reviewDir, "lines.txt"), ids.map((id, i) => `${i + 1} ${id}: ${text.get(id) ?? ""}`).join("\n"));
      return true;
      } catch (e) {
        ctx.signal.throwIfAborted();
        ctx.log(`The pictures were not checked: ${e instanceof Error ? e.message.slice(0, 300) : "unknown error"}`);
        return false;
      }
    },
    async ai(r) {
      const over = overLimit(state.spentUsd, rate, film.limitInr) ?? (r.session.resume ? noRoomToReload(state.spentUsd, state.reloadUsd, rate, film.limitInr) : null);
      if (over) return { ok: false, limit: false, notStarted: true, message: over, usd: 0 };
      ctx.log(`AI: ${r.step}`);
      progress.step(r.step);
      const scratch = await mkdtemp(path.join(tmpdir(), "mango-seed-"));
      const meter = createMeter({ rate, spentUsd: state.spentUsd, stopInr: film.limitInr });
      // The spend is written down while the run goes. The writes are chained, so none can land after the last one.
      let writing: Promise<unknown> = Promise.resolve();
      let wroteAt = 0;
      // A figure that arrives soon after a write is held back, then written by this timer: the stream can go quiet for
      // many minutes (a render) right after a reply's real figure arrives.
      let held: ReturnType<typeof setTimeout> | undefined;
      const note = () => {
        clearTimeout(held);
        held = undefined;
        wroteAt = Date.now();
        const usd = meter.usd();
        writing = writing.then(() => recordLiveSpend(db, videoId, usd)).catch((e: unknown) => ctx.log(`the spend was not saved: ${e instanceof Error ? e.message : "database error"}`));
      };
      const drawerLost = new AbortController();
      let boxed = false;
      try {
        // The director check runs in a folder of its own: it sees its pictures and lines, never the plan or the code,
        // and nothing it does is copied back into the film.
        const judging = r.step === "review";
        if (r.keepWork) await restoreWork();
        // A later part of a series draws with the saved cast: put there before the run, and again before the film is drawn.
        if (brief.series?.role === "next" && r.step !== "treatment") await restoreCast(castDir(root, brief.series.id), path.join(workDir, "film"));
        // A stop-motion film's drawing runs may make pictures: refused before anything starts when they cannot be paid for.
        let pictures: ImageToolDeps | null = null;
        if (animi && r.step !== "treatment") {
          try {
            const maker = a.animi?.maker ?? (await puppetFor(db, () => loadKeyring(), { root, workDir }));
            // Earlier runs' spend comes from the ledger, so a lost session or a deleted work folder never gives a film a fresh budget.
            const before = await puppetSpent(db, videoId);
            pictures = { ctx, maker, workDir, budgetScopes: await videoMoneyScopes(db, await loadVideo(db, ctx)), maxImages: PICTURES.max, capMicroUsd: PICTURES.capMicroUsd, before, turns: createTurns(), approve: a.animi?.approve ?? approveBudget(brief.pictureBudgetInr, rate) };
          } catch (e) {
            if (!(e instanceof KnownFailure)) throw e;
            return { ok: false, limit: false, notStarted: true, message: e.message, usd: 0 };
          }
        }
        // A free-form film's drawing runs have a terminal: its box lives for this one run.
        if (box && r.step !== "treatment" && !judging) {
          const why = await startBox();
          if (why) return { ok: false, limit: false, notStarted: true, message: why, usd: 0 };
          boxed = true;
        }
        const choice = engineFor(ctx.config.engine, r.step);
        const openCode = choice.runner === "opencode"
          ? await findOpenCode({ override: ctx.config.engine.openCodePath, platform: process.platform, home: homedir(), pathEnv: process.env.PATH ?? "" })
          : null;
        // OpenCode's own web tools stay off: its research uses the app's search and page reader.
        const webOf = (ws: Workspace): McpTool[] => (choice.runner === "opencode" && r.search
          ? researchTools({ workDir: ws.workDir, web: createWebTools({ searxUrl: process.env.SEARXNG_URL ?? "" }), fetched: new Map(), judge: () => ({ ok: true }) }).filter((t) => t.name !== "check_script")
          : []);
        const tools = (ws: Workspace): McpTool[] => {
          const all = filmTools({ ctx, renderer, videoId, filmDir, workDir: ws.workDir, size: brief.size, ffmpeg, onMilestone: (m) => {
            ctx.log(m);
            progress.milestone(m);
          }, ...(blender && { three: blender }), ...(cartoon && { cartoon, onDrawerLost: (e: Error) => drawerLost.abort(e) }), ...(a.approvedLines && { approvedLines: a.approvedLines }), ...(open && { sync }), ...(r.step === "build" || r.step === "fix" ? { voice: speak } : {}), ...(buildsObjects(blender, r.step) && { object: (name: string) => extras!.object(ctx, videoId, name) }) });
          // A 3D film has no web fonts: its captions are drawn by the app.
          const mine = new Set(["milestone", "voice_lines", "sound_check", "events"]);
          const offered = r.step === "treatment" ? [...all.filter((t) => t.name === "milestone"), ...webOf(ws)]
            : animi ? [...all.filter((t) => mine.has(t.name)), ...animiTools({ ctx, runner: pieces().runner, workDir: ws.workDir, filmDir, ffmpeg, onTool: (n) => progress.tool(n), ...(pictures && { turns: pictures.turns }) }), ...(pictures ? imageTools(pictures) : [])]
            : three ? all : [...all, fontTool({ filmDir }), ...(boxed ? boxTools({ box: box!, videoId, root, workDir: ws.workDir, signal: ctx.signal }) : []),
              ...(boxed && kitVersion === 2 ? modelTools({ box: box!, videoId, root, workDir: ws.workDir, filmDir, signal: ctx.signal, sources: modelSources, cache: modelCache(root), log: (l) => ctx.log(l) }) : [])];
          // The bar follows the tools the AI really uses, not only what it chooses to report.
          return offered.map((t): McpTool => ({ ...t, run: (args) => (progress.tool(t.name), t.run(args)) }));
        };
        const seeded = r.seed === "review" ? { refDirs: [{ from: reviewDir, to: "review" }] } : animi ? await animiSeeds(r.seed, scratch, style as AnimiStyleId) : await seedsFor(r.seed, scratch, style as FilmStyle, filmDir, kitVersion);
        // The owner's picked subject goes into every drawing run's film by the app's hand, with its pieces pictures as ref/subject/.
        const picked = subject?.status === "chosen" && r.seed === "film" && r.step !== "treatment" ? subject.model : null;
        if (picked) await placeSubject({ root, videoId, workDir, filmDir, refDir: path.join(scratch, "subject"), model: picked });
        const seeds = picked ? { ...seeded, refDirs: [...(seeded.refDirs ?? []), { from: path.join(scratch, "subject"), to: "subject" }] } : seeded;
        const engine: EngineDeps = { db, config: ctx.config.engine, seeds, tools: judging ? () => [] : tools, ...(a.childRegistry && { registry: a.childRegistry }), ...(openCode && { openCode }), ...a.engine, root: judging ? path.join(engineRoot, "review") : engineRoot };
        const res = await runEngine(engine, {
          videoId, stageRunId: ctx.claim.stageRunId, kind: "film", prompt: choice.runner === "opencode" && r.search ? `${r.prompt}\n\nSearch the web with the web_search tool and read pages with web_fetch.` : r.prompt, long: false, signal: AbortSignal.any([ctx.signal, drawerLost.signal]), runner: choice.runner, model: choice.model, inputs: r.inputs, keepWork: r.keepWork, session: r.session, search: choice.runner === "claude_code" && r.search,
          watch: (m) => {
            if (!m.searches) progress.writing(m.id, m.chars); // moves the bar while the AI writes for minutes with no tool call
            const stop = meter.watch(m);
            const wait = wroteAt + SPEND_EVERY_MS - Date.now();
            if (stop || wait <= 0) note();
            else held ??= setTimeout(note, wait);
            return stop;
          },
        });
        note();
        await writing;
        // What the run wrote is kept outside the scratch space. A refused file must not lose the run's cost.
        if (!judging) await syncFilm(workDir, filmDir, sync).catch((e: unknown) => ctx.log(`not saved: ${e instanceof Error ? e.message : "the film folder could not be copied"}`));
        // The worker is stopping (restart, cancel, time limit): this is no failure of the film. Nothing more is recorded, so
        // the run stays marked as unfinished and the next try carries on in its session. The spend is already written down.
        ctx.signal.throwIfAborted();
        drawerLost.signal.throwIfAborted(); // the same way: not the film's fault, and Retry carries the session on
        const spent = meter.usd() - state.spentUsd;
        const reloadUsd = meter.reloadUsd() ?? undefined;
        if (res.ok) return { ok: true, usd: res.usage.costUsdEquiv || spent, usage: res.usage, turns: res.turns, text: res.text, reloadUsd };
        const used = { usd: spent, usage: res.usage, turns: res.turns, reloadUsd };
        return res.limit ? { ok: false, limit: true, resumeAt: res.resumeAt, ...used } : { ok: false, limit: false, message: res.message, noSession: res.noSession ?? false, ...used };
      } finally {
        if (held) note();
        await writing;
        if (boxed) {
          await rememberHosts(filmDir, await box!.hosts(videoId).catch(() => [])).catch(() => undefined);
          await box!.stop(videoId).catch(() => undefined);
        }
        await rm(scratch, { recursive: true, force: true });
      }
    },
    async render() {
      let changed = false;
      if (brief.series?.role === "next") {
        await restoreWork();
        changed = await restoreCast(castDir(root, brief.series.id), path.join(workDir, "film"));
      }
      const lines = a.approvedLines ?? parseLines((await readWork("film/lines.json")) ?? "[]");
      const format = isWide(brief.size) ? "long" : "short";
      const mark = await loadWatermarkForVideo(db, videoId);
      const assets = open ? await checkAssets(filmDir, await rememberHosts(filmDir, [])) : null;
      const drawn = await renderAndCheck({
        ...(assets && { sync: ANYTHING_SYNC, credits: assets.credits }),
        ...(animi && { sync: ANIMI_SYNC, credits: [ANIMI_CREDIT, "Stop-motion toolkit licence: CC BY-NC 4.0, personal channel use only."] }),
        ...(mark && { stamp: (file: string) => stampWatermark({ file, mark, frame: frameOf(brief.size), tmpDir: ctx.attemptDir, ffmpeg: ffmpegRunner(ctx, undefined, 600_000) }) }),
        ...(a.approvedLines && { approvedLines: a.approvedLines }),
        blocking: (file) => mangoBlocking(file, { signal: ctx.signal, storageRoot: root, attemptDir: ctx.attemptDir, size: brief.size }, ctx.config.qa, format), ctx, renderer, videoId, filmDir, workDir, outDir, size: brief.size, seconds: lengthAsked(brief), lang: brief.lang, narration: lines.map((l) => l.say ?? l.text).join(" "), transcriber: await transcriber(), ffmpeg });
      // Both go to the film's one fix round.
      const cast = changed ? ["film/cast was changed; the app put the saved cast back. Make the film work with it."]
        // A cast that cannot be saved never starts a paid round by itself: it only joins one that is happening anyway.
        : brief.series?.role === "first" && drawn.failures.length ? await castProblems(filmDir) : [];
      const checked = cast.length ? { ...drawn, failures: [...drawn.failures, ...cast] } : drawn;
      return assets?.warnings.length ? { ...checked, warnings: assets.warnings.slice(0, 20) } : checked;
    },
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
  };
}
