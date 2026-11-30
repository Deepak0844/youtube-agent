// Makes one real film from a command (lemo engine plan, Part 2A). Runs inside the worker container, where the studio's
// Claude Code login, voice and renderers are:
//   npm run mango:film -- --topic "How a microwave heats food" [--size 1080x1920] [--seconds 60-90] [--lang en] [--notes "..."]
//   npm run mango:film -- --resume <video id>                     continue after a pause or a failure
//   npm run mango:film -- --resume <video id> --approve           approve what is waiting
//   npm run mango:film -- --resume <video id> --send-back "..."   send it back with notes
//   ... --review-frames                                           also stop at three sample frames before the build
// It stops for the treatment (and the frames, if asked for). Its files are in the studio's data folder: data/videos/<video id>/mango-out/.
import { createHash } from "node:crypto";
import { cp, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createStageContext } from "@/server/core/stage-handler";
import { uuidv7 } from "@/server/core/ids";
import { getEngineConfig } from "@/server/db/engine-config";
import { loadKeyring } from "@/server/db/master-key";
import { createPgPaidCallPorts } from "@/server/db/paid-call-adapter";
import { createPool } from "@/server/db/pool";
import { getSetting } from "@/server/db/settings";
import { commitStage, failStage, type Claim } from "@/server/db/stages";
import { createVideoRow } from "@/server/db/videos";
import { runEngine } from "@/server/engine/run";
import { noLinks, safeWorkPath } from "@/server/engine/mcp/work-paths";
import type { McpTool } from "@/server/engine/mcp/protocol";
import { defaultEngineRoot, type Workspace, type WorkspaceSeeds } from "@/server/engine/workspace";
import { istTime } from "@/server/engine/limit";
import { createMeter } from "@/server/mango/budget";
import { renderAndCheck } from "@/server/mango/check";
import { fontTool } from "@/server/mango/fonts";
import type { MangoSize } from "@/server/mango/jobs";
import type { FilmBrief } from "@/server/mango/prompts";
import { helperFromEnv, mangoRenderer } from "@/server/mango/renderer";
import { newFilmState, report, runFilm, type AiRequest, type FilmDeps, type FilmState } from "@/server/mango/steps";
import { syncFilm } from "@/server/mango/sync";
import { ffmpegRunner, filmTools } from "@/server/mango/tools";
import { parseLines, voiceFilm, type FilmLine } from "@/server/mango/voice";
import { selectRunner } from "@/server/providers/renderer/container-runner";
import { runChild } from "@/server/render/child";
import { openRegular } from "@/server/storage/regular-file";
import { storageRoot } from "@/server/storage/paths";
import { productionStageDeps } from "@/worker/handlers";
import { loadVideo, videoMoneyScopes } from "@/worker/stages/deps";
import { createTranscriberFor } from "@/worker/stages/stt-for";

const MODEL = "claude-sonnet-5-5";
const KIT = path.resolve("engine-kit/mango");
const STYLE = "iso-infographic";

function args(argv: string[]) {
  const out = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]!;
    if (!k.startsWith("--")) throw new Error(`unexpected ${k}`);
    if (k === "--approve" || k === "--review-frames") out.set(k, "yes");
    else out.set(k, argv[++i] ?? "");
  }
  return out;
}

function briefFrom(a: Map<string, string>): FilmBrief {
  const topic = a.get("--topic")?.trim();
  if (!topic || topic.length > 300) throw new Error('Give --topic "..." (up to 300 characters), or --resume <video id>.');
  const size = (a.get("--size") ?? "1080x1920") as MangoSize;
  if (size !== "1080x1920" && size !== "1920x1080") throw new Error("--size is 1080x1920 or 1920x1080.");
  const m = /^(\d{1,3})-(\d{1,3})$/.exec(a.get("--seconds") ?? "60-90");
  if (!m || Number(m[1]) < 10 || Number(m[2]) > 180 || Number(m[1]) > Number(m[2])) throw new Error("--seconds is like 60-90 (10 to 180).");
  const lang = a.get("--lang") ?? "en";
  if (lang !== "en" && lang !== "ta") throw new Error("--lang is en or ta.");
  return { topic, size, seconds: [Number(m[1]), Number(m[2])], lang, ...(a.get("--notes") ? { notes: a.get("--notes")!.slice(0, 4000) } : {}) };
}

/** The read-only files a run gets, laid out in a scratch folder. The treatment gets no demo: it is not there at all. */
async function seedsFor(seed: AiRequest["seed"], scratch: string): Promise<WorkspaceSeeds> {
  if (seed === "film") {
    return { refDirs: [{ from: path.join(KIT, "guides"), to: "guides" }, { from: path.join(KIT, "styles", STYLE), to: "style" }, { from: path.join(KIT, "core"), to: "core" }] };
  }
  const guides = path.join(scratch, "guides");
  const style = path.join(scratch, "style");
  for (const d of [guides, style]) await mkdir(d, { recursive: true });
  await cp(path.join(KIT, "guides", "DIRECTOR.md"), path.join(guides, "DIRECTOR.md"));
  await cp(path.join(KIT, "styles", STYLE, "STYLE.md"), path.join(style, "STYLE.md"));
  return { refDirs: [{ from: guides, to: "guides" }, { from: style, to: "style" }] };
}

async function main(): Promise<number> {
  const a = args(process.argv.slice(2));
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set: run this inside the worker container (npm run mango:film).");
  const db = createPool(url);
  const root = storageRoot();
  try {
    let videoId = a.get("--resume") ?? "";
    let state: FilmState;
    const outOf = (id: string) => path.join(root, "videos", id, "mango-out");
    if (videoId) {
      if (!/^[0-9a-f-]{36}$/.test(videoId)) throw new Error("--resume needs the video id printed when the film was started.");
      state = JSON.parse(await readFile(path.join(outOf(videoId), "state.json"), "utf8")) as FilmState;
    } else {
      const brief = briefFrom(a);
      videoId = (await createVideoRow(db, { format: "short", kind: "mango", language: brief.lang, topic: brief.topic })).id;
      state = newFilmState(brief, { reviewFrames: a.has("--review-frames") });
    }
    const out = outOf(videoId);
    const filmDir = path.join(root, "videos", videoId, "mango");
    for (const d of [out, filmDir]) await mkdir(d, { recursive: true });
    const save = async (s: FilmState) => {
      await writeFile(path.join(out, "state.json.tmp"), JSON.stringify(s, null, 1));
      await rename(path.join(out, "state.json.tmp"), path.join(out, "state.json"));
    };
    await save(state);
    console.log(`Film ${videoId}  (files: data/videos/${videoId}/mango-out/)`);

    // One spend record for this call of the command, so voice calls go through the studio's usual reserve and settle.
    const config = await getEngineConfig(db);
    const stageRunId = uuidv7();
    const workerId = `mango-film:${uuidv7()}`;
    const lease = await db.query<{ lease_until: Date }>(
      "insert into stage_runs (id, video_id, name, status, input_hash, fence, lease_owner, lease_until) values ($1,$2,'film_cli','running',$3,1,$4, clock_timestamp() + interval '6 hours') returning lease_until",
      [stageRunId, videoId, createHash("sha256").update(stageRunId).digest("hex"), workerId],
    );
    const claim: Claim = { stageRunId, fence: 1, workerId, leaseUntil: lease.rows[0]!.lease_until, jobId: "" };
    const stop = new AbortController();
    process.once("SIGINT", () => stop.abort(new Error("stopped")));
    const ctx = createStageContext({ stage: { id: stageRunId, name: "film_cli", inputHash: "film", videoId }, claim, config, signal: stop.signal, paid: createPgPaidCallPorts(db), log: (l) => console.log(`  ${l}`) }).ctx;
    ctx.attemptDir = path.join(root, "videos", videoId, `mango-attempt-${stageRunId}`);
    await mkdir(ctx.attemptDir, { recursive: true });

    const stageDeps = productionStageDeps(db, {}, root);
    const runner = selectRunner(process.env, { storageRoot: root, docker: { runChild: (s) => runChild(s) } });
    const renderer = mangoRenderer({ root, helper: helperFromEnv(process.env), runner });
    console.log(`Drawing: ${(await renderer.where()).reason}`);
    const ffmpeg = ffmpegRunner(ctx);
    const transcriber = createTranscriberFor(db, () => loadKeyring());
    const speak = async (lines: FilmLine[]) => {
      const video = await loadVideo(db, ctx);
      const choice = await stageDeps.voiceFor({ lang: state.brief.lang, format: "short", kind: "mango", budgetScopes: await videoMoneyScopes(db, video) });
      return voiceFilm(ctx, stageDeps, { lines, lang: state.brief.lang, filmDir, choice, transcriber: await transcriber(), onLine: (i) => console.log(`  voice: line ${i + 1} of ${lines.length}`) });
    };

    const rate = Number(await getSetting(db, "display.inr_rate"));
    const engineRoot = defaultEngineRoot();
    const workDir = path.join(engineRoot, "videos", videoId, "engine", "work");
    const readWork = async (rel: string): Promise<string | null> => {
      if (rel.startsWith("film/") && state.session) await restoreWork(); // the work folder does not survive a container restart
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
    /** The work folder lives in the container's scratch space: after a restart, what was drawn comes back from the film folder. */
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

    const deps: FilmDeps = {
      async ai(r) {
        console.log(`AI: ${r.step}…`);
        const scratch = await mkdtemp(path.join(tmpdir(), "mango-seed-"));
        const meter = createMeter({ rate, spentUsd: state.spentUsd });
        try {
          if (r.keepWork) await restoreWork();
          const tools = (ws: Workspace): McpTool[] => {
            const film = filmTools({ ctx, renderer, videoId, filmDir, workDir: ws.workDir, size: state.brief.size, ffmpeg, onMilestone: (m) => console.log(`  ${m}`), ...(r.step === "build" || r.step === "fix" ? { voice: speak } : {}) });
            return r.step === "treatment" ? film.filter((t) => t.name === "milestone") : [...film, fontTool({ filmDir })];
          };
          const res = await runEngine(
            { db, root: engineRoot, config: { ...config.engine, enabled: true }, seeds: await seedsFor(r.seed, scratch), tools },
            { videoId, stageRunId, kind: "film", prompt: r.prompt, long: false, signal: stop.signal, model: MODEL, inputs: r.inputs, keepWork: r.keepWork, watch: (m) => meter.watch(m), session: r.session, search: r.search },
          );
          // What the run wrote is kept outside the container's scratch space. A refused file must not lose the run's cost.
          await syncFilm(workDir, filmDir).catch((e: unknown) => console.log(`  not saved: ${e instanceof Error ? e.message : "the film folder could not be copied"}`));
          const spent = meter.usd() - state.spentUsd;
          if (res.ok) return { ok: true, usd: res.usage.costUsdEquiv || spent, usage: res.usage, turns: res.turns };
          return res.limit ? { ok: false, limit: true, resumeAt: res.resumeAt, usd: spent } : { ok: false, limit: false, message: res.message, usd: spent };
        } finally {
          await rm(scratch, { recursive: true, force: true });
        }
      },
      readWork,
      voice: speak,
      async frames(times) {
        await syncFilm(workDir, filmDir);
        const drawn = await renderer.run(ctx, { videoId, size: state.brief.size, job: { kind: "stills", times } });
        await mkdir(path.join(out, "review"), { recursive: true });
        return Promise.all(drawn.files.map(async (f) => { const name = `review/${path.basename(f)}`; await cp(path.join(filmDir, f), path.join(out, name)); return name; }));
      },
      async render() {
        console.log("App: rendering and checking the film…");
        const lines = parseLines((await readWork("film/lines.json")) ?? "[]");
        return renderAndCheck({ ctx, renderer, videoId, filmDir, workDir, outDir: out, size: state.brief.size, seconds: state.brief.seconds, lang: state.brief.lang, narration: lines.map((l) => l.say ?? l.text).join(" "), transcriber: await transcriber(), ffmpeg });
      },
      save,
      now: () => Date.now(),
      newId: () => crypto.randomUUID(),
    };

    const decision = a.has("--approve") ? ({ approve: true } as const) : a.has("--send-back") ? { notes: a.get("--send-back")! } : undefined;
    let result: Awaited<ReturnType<typeof runFilm>>;
    try {
      result = await runFilm(deps, state, decision);
    } catch (e) {
      await failStage(db, claim, "film_cli_failed").catch(() => undefined);
      throw e;
    } finally {
      await rm(ctx.attemptDir, { recursive: true, force: true }).catch(() => undefined);
    }
    await commitStage(db, claim, { status: result.status });
    await writeFile(path.join(out, "report.md"), `${report(state, rate)}\n`);
    console.log(`\n${report(state, rate)}\n`);
    const again = `npm run mango:film -- --resume ${videoId}`;
    if (result.status === "waiting") {
      let shown = result.files;
      if (result.gate === "treatment") {
        await mkdir(path.join(out, "review"), { recursive: true });
        shown = await Promise.all(result.files.map(async (f) => { const name = `review/${path.basename(f)}`; await writeFile(path.join(out, name), (await readWork(f)) ?? ""); return name; }));
      }
      console.log(`WAITING FOR YOU: ${result.gate === "treatment" ? "the facts, the treatment and the narration" : "the sample frames"}. Look at:`);
      for (const f of shown) console.log(`  data/videos/${videoId}/mango-out/${f}`);
      console.log(`Approve:    ${again} --approve\nSend back:  ${again} --send-back "what to change"`);
      return 0;
    }
    if (result.status === "paused") {
      console.log(`PAUSED: the Claude usage limit. Continue after ${istTime(result.until)}:  ${again}`);
      return 0;
    }
    if (result.status === "failed") {
      console.log(`STOPPED: ${result.message}\nTry again:  ${again}`);
      return 1;
    }
    console.log(result.finalPath ? `DONE: data/videos/${videoId}/mango-out/final.mp4` : "NO FILM: it could not be rendered.");
    return result.finalPath && result.failures.length === 0 ? 0 : 1;
  } finally {
    await db.end().catch(() => undefined);
  }
}

main().then((code) => process.exit(code), (e: unknown) => {
  console.error(e instanceof Error ? e.message : "failed");
  process.exit(1);
});
