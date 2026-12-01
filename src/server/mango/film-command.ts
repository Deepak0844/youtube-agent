import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type pg from "pg";
import type { EngineConfig } from "@/server/core/engine-config";
import { uuidv7 } from "@/server/core/ids";
import { KnownFailure } from "@/server/core/paid-call";
import { createStageContext } from "@/server/core/stage-handler";
import { createFilm, loadFilm } from "@/server/db/films";
import { createPgPaidCallPorts } from "@/server/db/paid-call-adapter";
import { commitStage, failStage, type Claim } from "@/server/db/stages";
import { loadFilmStopInr, loadInrRate } from "@/server/db/system-settings";
import { createVideoRow } from "@/server/db/videos";
import { openRegular } from "@/server/storage/regular-file";
import type { StageDeps } from "@/worker/stages/deps";
import { filmDeps, type FilmWiring, type FilmWiringArgs } from "./deps";
import { isBlender, type FilmBrief } from "./prompts";
import { report, runFilm, type FilmDeps, type FilmOutcome } from "./steps";
import { parseLines, type FilmLine } from "./voice";

// The early test of 3D films (Plan A): one film made from a command, before there is any screen for it. It uses the
// app's own film steps, rupee limit and wiring, and stops for the owner at the plan and at the test pictures.
// SAFETY: a film row lets the app's worker spend on a film. A test film is made as a CANCELLED video, which the worker
// never advances, so only this command, run by the owner, ever works on it.

export type TestBrief = Pick<FilmBrief, "topic" | "seconds" | "lang" | "notes">;

export async function startTestFilm(db: pg.Pool, input: TestBrief): Promise<string> {
  const brief: FilmBrief = { ...input, size: "1080x1920", style: "blender-3d" };
  const limit = await loadFilmStopInr(db);
  const client = await db.connect();
  try {
    await client.query("begin");
    const videoId = (await createVideoRow(client, { format: "short", kind: "mango", language: brief.lang, topic: `3D test: ${brief.topic}`.slice(0, 300), notes: brief.notes ?? null })).id;
    // In the same transaction: it is never seen as a video the worker may work on.
    await client.query("update videos set status = 'cancelled' where id = $1", [videoId]);
    await createFilm(client, videoId, brief, limit, uuidv7(), { reviewFrames: true });
    await client.query("commit");
    return videoId;
  } catch (e) {
    await client.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

export interface TestFilmArgs {
  db: pg.Pool;
  root: string;
  videoId: string;
  config: EngineConfig;
  stage: StageDeps;
  signal: AbortSignal;
  log(line: string): void;
  decision?: { approve: true } | { notes: string };
  childRegistry?: FilmWiringArgs["childRegistry"];
  /** Tests only. */
  renderer?: FilmWiringArgs["renderer"];
  override?(wiring: FilmWiring): Partial<Pick<FilmDeps, "ai" | "voice" | "render">>;
}

const NOT_OURS = "This is not a 3D test film, so nothing is done with it.";

/** Runs the film's steps until it stops: at the plan, at the test pictures, at a limit, or finished. */
export async function continueTestFilm(a: TestFilmArgs): Promise<{ outcome: FilmOutcome; outDir: string; report: string }> {
  const film = /^[0-9a-f-]{36}$/.test(a.videoId) ? await loadFilm(a.db, a.videoId) : null;
  const video = film ? (await a.db.query<{ status: string }>("select status from videos where id = $1", [a.videoId])).rows[0] : undefined;
  if (!film || !isBlender(film.brief.style) || video?.status !== "cancelled") throw new KnownFailure(NOT_OURS);
  const { state } = film;

  // One stage record for this call, so spend and the film's progress are saved the way the worker saves them.
  const stageRunId = uuidv7();
  const workerId = `blender-film:${uuidv7()}`;
  const lease = await a.db.query<{ lease_until: Date }>(
    "insert into stage_runs (id, video_id, name, status, input_hash, fence, lease_owner, lease_until) values ($1,$2,'film_cli','running',$3,1,$4, clock_timestamp() + interval '12 hours') returning lease_until",
    [stageRunId, a.videoId, createHash("sha256").update(stageRunId).digest("hex"), workerId],
  );
  const claim: Claim = { stageRunId, fence: 1, workerId, leaseUntil: lease.rows[0]!.lease_until, jobId: "" };
  const attemptDir = path.join(a.root, "videos", a.videoId, `blender-attempt-${stageRunId}`);
  try {
    const ctx = createStageContext({ stage: { id: stageRunId, name: "film_cli", inputHash: "film", videoId: a.videoId }, claim, config: a.config, signal: a.signal, paid: createPgPaidCallPorts(a.db), log: a.log }).ctx;
    ctx.attemptDir = attemptDir;
    await mkdir(attemptDir, { recursive: true });

    const filmDir = path.join(a.root, "videos", a.videoId, "mango");
    // Approving the plan fixes the narration: from then on only these lines may be voiced or heard.
    const approvedFile = path.join(a.root, "videos", a.videoId, "approved-lines.json");
    if (a.decision && "approve" in a.decision && state.gate?.id === "treatment") await writeFile(approvedFile, await plain(path.join(filmDir, "lines.json")));
    const approvedLines: FilmLine[] | undefined = await readFile(approvedFile, "utf8").then((t) => parseLines(t), () => undefined);

    const wiring = await filmDeps({ db: a.db, ctx, root: a.root, film, stage: a.stage, ...(approvedLines && { approvedLines }), ...(a.childRegistry && { childRegistry: a.childRegistry }), ...(a.renderer && { renderer: a.renderer }) });
    const outcome = await runFilm({ ...wiring, ...a.override?.(wiring) }, state, a.decision);

    if (outcome.status === "waiting" && outcome.gate === "treatment") {
      const review = path.join(wiring.outDir, "review");
      await rm(review, { recursive: true, force: true });
      await mkdir(review, { recursive: true });
      for (const f of outcome.files) await writeFile(path.join(review, path.basename(f)), (await wiring.readWork(f)) ?? "");
    }
    if (outcome.status === "done" && outcome.finalPath && path.dirname(outcome.finalPath) !== wiring.outDir) await cp(outcome.finalPath, path.join(wiring.outDir, "final.mp4"));
    const text = report(state, await loadInrRate(a.db));
    await writeFile(path.join(wiring.outDir, "report.md"), `${text}\n`);
    await commitStage(a.db, claim, { status: outcome.status });
    return { outcome, outDir: wiring.outDir, report: text };
  } catch (e) {
    await failStage(a.db, claim, "blender_film_failed").catch(() => undefined);
    throw e;
  } finally {
    await rm(attemptDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function plain(file: string): Promise<string> {
  const fh = await openRegular(file);
  try {
    if ((await fh.stat()).size > 256 * 1024) throw new KnownFailure("The narration file is too big.");
    return await fh.readFile("utf8");
  } finally {
    await fh.close();
  }
}
