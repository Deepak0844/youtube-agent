import { cp, lstat, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type pg from "pg";
import { filmStyle } from "@/server/core/film-form";
import { createFilmProgress, filmRenderer } from "@/server/core/film-view";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { recordLiveSpend, saveFilmState, type FilmRow } from "@/server/db/films";
import { loadKeyring } from "@/server/db/master-key";
import { loadInrRate } from "@/server/db/system-settings";
import { noLinks, safeWorkPath } from "@/server/engine/mcp/work-paths";
import type { McpTool } from "@/server/engine/mcp/protocol";
import { runEngine, type EngineDeps } from "@/server/engine/run";
import { defaultEngineRoot, type Workspace, type WorkspaceSeeds } from "@/server/engine/workspace";
import { selectRunner } from "@/server/providers/renderer/container-runner";
import type { Transcriber } from "@/server/providers/stt/voicestudio-stt";
import { runChild, type ChildRegistry } from "@/server/render/child";
import { openRegular } from "@/server/storage/regular-file";
import { loadVideo, videoMoneyScopes, type StageDeps } from "@/worker/stages/deps";
import { mangoBlocking } from "@/worker/stages/qa";
import { createTranscriberFor } from "@/worker/stages/stt-for";
import { createMeter } from "./budget";
import { renderAndCheck } from "./check";
import { fontTool } from "./fonts";
import { helperFromEnv, mangoRenderer } from "./renderer";
import type { AiRequest, FilmDeps, FilmState } from "./steps";
import { syncFilm } from "./sync";
import { ffmpegRunner, filmTools, type FilmToolDeps } from "./tools";
import { parseLines, voiceFilm, type FilmLine } from "./voice";

// Everything the film steps (steps.ts) touch, wired to the real app: the AI runs with their rupee stop, the voice, the
// renderers, the work folder and the saved progress. One of these is built for each run of a film stage.

const MODELS = { sonnet: "claude-sonnet-5-5", opus: "claude-opus-5-5" } as const;
const KIT = path.resolve("engine-kit/mango");
/** How often a running film's spend is written down. A crash can lose at most this much of it. */
const SPEND_EVERY_MS = 2000;

export interface FilmWiringArgs {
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
  renderer?: FilmToolDeps["renderer"] & Parameters<typeof renderAndCheck>[0]["renderer"];
  transcriber?: Transcriber;
}

export interface FilmWiring extends FilmDeps {
  filmDir: string;
  workDir: string;
  /** Where the finished film and its papers are put. */
  outDir: string;
  /** The work folder lives in scratch space: after a restart, what was drawn comes back from the film folder. */
  restoreWork(): Promise<void>;
}

/** The read-only files a run gets, laid out in a scratch folder. The treatment gets no demo: it is not there at all. */
async function seedsFor(seed: AiRequest["seed"], scratch: string, styleId: string): Promise<WorkspaceSeeds> {
  if (seed === "film") {
    return { refDirs: [{ from: path.join(KIT, "guides"), to: "guides" }, { from: path.join(KIT, "styles", styleId), to: "style" }, { from: path.join(KIT, "core"), to: "core" }] };
  }
  const guides = path.join(scratch, "guides");
  const style = path.join(scratch, "style");
  for (const d of [guides, style]) await mkdir(d, { recursive: true });
  await cp(path.join(KIT, "guides", "DIRECTOR.md"), path.join(guides, "DIRECTOR.md"));
  await cp(path.join(KIT, "styles", styleId, "STYLE.md"), path.join(style, "STYLE.md"));
  return { refDirs: [{ from: guides, to: "guides" }, { from: style, to: "style" }] };
}

export async function filmDeps(a: FilmWiringArgs): Promise<FilmWiring> {
  const { db, ctx, root, film } = a;
  const { videoId, state, brief } = film;
  if (!ctx.config.engine.enabled) throw new KnownFailure("The new engine is switched off in Settings.");
  // The id names a folder of the kit: only a listed one is ever used, checked before anything is spent.
  const style = filmStyle(brief.style)?.id;
  if (!style) throw new KnownFailure("This film's style is not one the app has.");
  const save = (s: FilmState) => saveFilmState(db, ctx.claim, videoId, s);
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
  for (const d of [filmDir, outDir]) await mkdir(d, { recursive: true });
  const run = (spec: Parameters<typeof runChild>[0]) => runChild(spec, { registry: a.childRegistry });
  // Only the long "make the film" step has a bar; research and plan cannot be measured, so it shows none.
  const progress = createFilmProgress((percent, note) => (ctx.stage.name === "render" ? ctx.progress?.(percent, note) : undefined));
  const drawer = a.renderer ?? mangoRenderer({ root, helper: helperFromEnv(process.env), runner: selectRunner(process.env, { storageRoot: root, docker: { runChild: run } }) });
  const renderer = filmRenderer(drawer, progress) as NonNullable<FilmWiringArgs["renderer"]>;
  const ffmpeg = ffmpegRunner(ctx);
  const transcriber = async () => a.transcriber ?? (await createTranscriberFor(db, () => loadKeyring())());
  const speak = async (lines: FilmLine[]) => {
    const video = await loadVideo(db, ctx);
    const choice = await a.stage.voiceFor({ lang: brief.lang, format: video.format, kind: "mango", budgetScopes: await videoMoneyScopes(db, video) });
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

  return {
    filmDir,
    workDir,
    outDir,
    restoreWork,
    readWork,
    save,
    voice: speak,
    async frames() {
      throw new KnownFailure("The app has no sample-frame step.");
    },
    async ai(r) {
      ctx.log(`AI: ${r.step}`);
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
      try {
        if (r.keepWork) await restoreWork();
        const tools = (ws: Workspace): McpTool[] => {
          const all = filmTools({ ctx, renderer, videoId, filmDir, workDir: ws.workDir, size: brief.size, ffmpeg, onMilestone: (m) => {
            ctx.log(m);
            progress.milestone(m);
          }, ...(a.approvedLines && { approvedLines: a.approvedLines }), ...(r.step === "build" || r.step === "fix" ? { voice: speak } : {}) });
          const offered = r.step === "treatment" ? all.filter((t) => t.name === "milestone") : [...all, fontTool({ filmDir })];
          // The bar follows the tools the AI really uses, not only what it chooses to report.
          return offered.map((t): McpTool => ({ ...t, run: (args) => (progress.tool(t.name), t.run(args)) }));
        };
        const engine: EngineDeps = { db, root: engineRoot, config: ctx.config.engine, seeds: await seedsFor(r.seed, scratch, style), tools, ...(a.childRegistry && { registry: a.childRegistry }), ...a.engine };
        const res = await runEngine(engine, {
          videoId, stageRunId: ctx.claim.stageRunId, kind: "film", prompt: r.prompt, long: false, signal: ctx.signal, model: MODELS[ctx.config.engine.model], inputs: r.inputs, keepWork: r.keepWork, session: r.session, search: r.search,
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
        await syncFilm(workDir, filmDir).catch((e: unknown) => ctx.log(`not saved: ${e instanceof Error ? e.message : "the film folder could not be copied"}`));
        // The worker is stopping (restart, cancel, time limit): this is no failure of the film. Nothing more is recorded, so
        // the run stays marked as unfinished and the next try carries on in its session. The spend is already written down.
        ctx.signal.throwIfAborted();
        const spent = meter.usd() - state.spentUsd;
        if (res.ok) return { ok: true, usd: res.usage.costUsdEquiv || spent, usage: res.usage, turns: res.turns };
        return res.limit ? { ok: false, limit: true, resumeAt: res.resumeAt, usd: spent } : { ok: false, limit: false, message: res.message, noSession: res.noSession ?? false, usd: spent };
      } finally {
        if (held) note();
        await writing;
        await rm(scratch, { recursive: true, force: true });
      }
    },
    async render() {
      const lines = a.approvedLines ?? parseLines((await readWork("film/lines.json")) ?? "[]");
      const format = brief.size === "1920x1080" ? "long" : "short";
      return renderAndCheck({
        ...(a.approvedLines && { approvedLines: a.approvedLines }),
        blocking: (file) => mangoBlocking(file, { signal: ctx.signal, storageRoot: root, attemptDir: ctx.attemptDir }, ctx.config.qa, format), ctx, renderer, videoId, filmDir, workDir, outDir, size: brief.size, seconds: brief.seconds, lang: brief.lang, narration: lines.map((l) => l.say ?? l.text).join(" "), transcriber: await transcriber(), ffmpeg });
    },
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
  };
}
