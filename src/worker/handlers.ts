import { mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type pg from "pg";
import { KnownFailure } from "@/server/core/paid-call";
import { STAGE_NAMES, stagePlan, type StageName } from "@/server/core/pipeline-plan";
import { createSemaphore } from "@/server/core/semaphore";
import type { StageHandler } from "@/server/core/stage-handler";
import { AssetRefused, registerAsset } from "@/server/db/assets";
import { recordAudit } from "@/server/db/audit";
import { assetForJob, claimIngestJob, expireReceiving, loadLimits, MAX_INGEST_TRIES, markDone, markRejected, requeueJob, runningIngestIds } from "@/server/db/ingest-jobs";
import { loadKeyring } from "@/server/db/master-key";
import { createLlmClient } from "@/server/llm/client";
import { defaultModelDeps } from "@/server/llm/default-deps";
import { createImageFor } from "@/server/wiring/image-wire";
import { selectRunner } from "@/server/providers/renderer/container-runner";
import { sweepRenderContainers } from "@/server/providers/renderer/run-container";
import { createStillThumbnails } from "@/server/render/still-thumbnail";
import { isWorkerAlive } from "@/server/db/child-processes";
import type { WorkerHooks } from "./runtime";
import { runChild, type ChildRegistry } from "@/server/render/child";
import { scanVideo } from "@/server/render/qa-scan";
import { ingestAudio, ingestImage, type IngestDeps } from "@/server/render/ingest";
import { storageRoot } from "@/server/storage/paths";
import { createVoiceFor, whisperAligner } from "./stages/voice-for";
import { withAttempt } from "./stages/attempt";
import { thumbnailAttempt } from "./stages/thumbnail";
import { replyDraftsAttempt } from "./stages/reply-drafts";
import { fetchKeywords } from "@/server/providers/keywords";
import { seoAttempt } from "./stages/seo";
import { subjectAttempt } from "./stages/subject";
import { selectBox } from "@/server/box/client";
import { mangoRenderer } from "@/server/mango/renderer";
import { loadSubject, saveSubject } from "@/server/models/subject";
import { vaultModelSources } from "@/server/models/vault-sources";
import type { StageDeps } from "./stages/deps";
import { filmDraftAttempt, filmLookAttempt, filmRenderAttempt } from "./stages/film";
import { qaAttempt } from "./stages/qa";

// Tasks 15/20 supply concrete handlers. There is deliberately no fake production fallback.
export type StageHandlers = Partial<Record<StageName, StageHandler>>;
export function createStageDispatcher(handlers: StageHandlers, concurrentRenders: number): StageHandler {
  const render = createSemaphore(concurrentRenders);
  // From the full Mango route (3D look step included): the film's render step takes a render slot.
  const resources = new Map(stagePlan("mango", "short", { requireEvidence: false, film3d: true }).map((s) => [s.stage, s.resource]));
  return async (ctx) => {
    const name = ctx.stage.name;
    if (!(STAGE_NAMES as readonly string[]).includes(name)) throw new KnownFailure("unknown stage");
    const handler = Object.hasOwn(handlers, name) ? handlers[name as StageName] : undefined;
    if (!handler) throw new KnownFailure(`missing stage handler: ${name}`);
    const run = async () => {
      if (ctx.signal.aborted) throw ctx.signal.reason;
      return handler(ctx);
    };
    return resources.get(name as StageName) === "render" ? render.run(run) : run();
  };
}

/**
 * Worker hooks for the real worker: after taking its lock it removes render containers whose worker is dead (a live
 * sibling's renders are kept).
 */
export function workerHooksFor(pool: pg.Pool, env: Record<string, string | undefined>): Partial<WorkerHooks> {
  if (env.ENGINE_DRY_RUN === "1") return {}; // the e2e worker (fake uploader, no stages) never touches Docker
  const runner = selectRunner(env, { storageRoot: storageRoot(), docker: { runChild: (spec) => runChild(spec) } }); // only list and remove are used here
  return { sweepRenderContainers: () => sweepRenderContainers({ runner, isAlive: (id) => isWorkerAlive(pool, id) }) };
}

const notWired = (): never => { throw new KnownFailure("This step is not wired in production yet."); };

/**
 * Real deps for the voice, mux and sound stages. Every ffmpeg/ffprobe/whisper child goes through the worker's registry
 * (which already carries the worker id), so a crash leaves them in child_processes for the orphan sweep.
 */
export function productionStageDeps(pool: pg.Pool, env: { childRegistry?: ChildRegistry; workerId?: string } = {}, root: string = storageRoot()): StageDeps {
  const run = (spec: Parameters<typeof runChild>[0]) => runChild(spec, { registry: env.childRegistry });
  return {
    db: pool, root, voiceFor: createVoiceFor(pool, () => loadKeyring()), align: whisperAligner(run),
    qaScan: scanVideo,
    keywords: fetchKeywords,
    mix: { runChild: run, audioRoot: path.join(root, "audio") },
    // Build plans no paid images (empty cost plan); generate is not wired. Nothing calls image, and if it did it refuses.
    paidImages: false,
    imageFor: createImageFor(pool, () => loadKeyring(), root),
    ingest: { runChild: run },
    image: { capability: { id: "none", refImages: false, seed: false, aspects: [], maxRefs: 0 }, quote: notWired, generate: notWired },
    // The long-video thumbnail: a moment from the film (or the owner's picture), made in the app (still-thumbnail.ts).
    thumbnails: createStillThumbnails({ root }),
    renderer: { render: notWired }, // no engine draws video yet
  };
}

/**
 * The handlers the real worker runs: the Mango film (draft, look, render), its check (qa), and the on-demand thumbnail, SEO and
 * reply drafts.
 */
export function productionHandlers(pool: pg.Pool, env: { childRegistry?: ChildRegistry; workerId?: string } = {}): StageHandlers {
  const deps = productionStageDeps(pool, env);
  const fin = { db: deps.db, root: deps.root };
  // On demand only: the 'titles' model route, same wiring and budget scopes as Build.
  const seo: StageHandler = async (ctx) => {
    const models = await defaultModelDeps(pool, () => loadKeyring());
    return withAttempt(fin, seoAttempt({ ...deps, makeLlm: (scopes) => createLlmClient({ db: pool, ...models, budgetScopes: () => scopes }) }))(ctx);
  };
  // On demand only: the 'comment_replies' model route. Saves HELD drafts; it never posts anything.
  const replyDrafts: StageHandler = async (ctx) => {
    const models = await defaultModelDeps(pool, () => loadKeyring());
    return withAttempt(fin, replyDraftsAttempt({ ...deps, makeLlm: (scopes) => createLlmClient({ db: pool, ...models, budgetScopes: () => scopes }) }))(ctx);
  };
  // draft, look and render are the stages of a Mango film (stages/film.ts).
  const film = { db: pool, root: deps.root, stage: deps, ...(env.childRegistry && { childRegistry: env.childRegistry }) };
  return {
    draft: withAttempt(fin, filmDraftAttempt(film)),
    look: withAttempt(fin, filmLookAttempt(film)),
    render: withAttempt(fin, filmRenderAttempt(film)),
    qa: withAttempt(fin, qaAttempt(deps)),
    thumbnail: withAttempt(fin, thumbnailAttempt(deps)),
    seo,
    reply_drafts: replyDrafts,
    // On demand only: the subject model the owner picked on the script step, prepared in the box (no AI, no spend).
    subject: withAttempt(fin, subjectAttempt({
      root: deps.root, box: selectBox(process.env, deps.root), sources: vaultModelSources(pool),
      subjects: { load: (id) => loadSubject(pool, id), save: (id, s) => saveSubject(pool, id, s) },
      drawPieces: (ctx, dir) => mangoRenderer({ root: deps.root, helper: null, runner: selectRunner(process.env, { storageRoot: deps.root, docker: { runChild: (spec) => runChild(spec, { registry: env.childRegistry }) } }), ...(env.workerId !== undefined && { workerId: env.workerId }) }).drawDir(ctx, dir, [0, 1, 2], "720x1280"),
    })),
  };
}

class IngestRefused extends Error {}

const exists = (f: string): Promise<boolean> => stat(f).then(() => true, () => false);
const INTERRUPTED = "Interrupted. Upload it again.";

/**
 * Worker start (one worker holds the lock, so a `running` row belongs to a dead one). The asset may already be registered
 * (done); else if the spooled file is still there the job goes back to the queue; else the bytes are gone and the owner
 * is asked to upload again. Never deletes files.
 */
export async function recoverRunningIngest(pool: pg.Pool, root: string): Promise<void> {
  for (const id of await runningIngestIds(pool)) {
    if (await assetForJob(pool, id)) await finishRegistered(pool, id);
    else if (await exists(path.join(root, "assets-incoming", id))) await requeueJob(pool, id);
    else await markRejected(pool, id, INTERRUPTED);
  }
}

/** Ends upload rows that never finished arriving and removes their partial files. */
export async function sweepStaleUploads(pool: pg.Pool, root: string): Promise<void> {
  for (const id of await expireReceiving(pool)) {
    await rm(path.join(root, "assets-incoming", `${id}.part`), { force: true });
    await rm(path.join(root, "assets-incoming", id), { force: true });
  }
}

async function finishRegistered(pool: pg.Pool, jobId: string): Promise<void> {
  const assetId = await assetForJob(pool, jobId);
  if (!assetId) return;
  await markDone(pool, jobId, assetId);
  await recordAudit(pool, "asset.added", { job: jobId, assetId, recovered: true });
}

/**
 * The `ingest` job: checks one spooled upload in the sandbox and writes the assets row, or rejects it with a plain reason.
 * Redelivery-safe: only a `queued` row can be claimed, so a duplicate or replayed job does nothing. Nothing here builds a
 * path from the file name: both folders are job ids. The assets row and the job's `done` are one transaction, and once
 * the row exists its files are never deleted here.
 */
export async function handleIngestJob(pool: pg.Pool, deps: IngestDeps & { root: string }, jobId: string): Promise<{ ran: boolean }> {
  const job = await claimIngestJob(pool, jobId);
  if (!job || !job.kind) return { ran: false };
  if (await assetForJob(pool, job.id)) {
    await finishRegistered(pool, job.id); // a run that registered the asset but died before finishing: nothing to redo
    return { ran: true };
  }
  const src = path.join(deps.root, "assets-incoming", job.id);
  const rel = `assets/${job.id}`;
  const dest = path.join(deps.root, rel);
  let assetId: string;
  let duplicate: boolean;
  try {
    await mkdir(dest, { recursive: true });
    const limits = await loadLimits(pool);
    const args = { srcPath: src, destDir: dest, stageRunId: job.id };
    const r = job.kind === "image"
      ? await ingestImage(deps, { ...args, maxBytes: limits.maxImageBytes, maxPixels: limits.maxPixels })
      : await ingestAudio(deps, { ...args, maxBytes: limits.maxAudioBytes });
    if (!r.ok) throw new IngestRefused(r.message);
    const refs = Object.fromEntries(Object.entries(r.files).map(([role, f]) => [role, `${rel}/${path.basename(f)}`]));
    const { main, ...derivedRefs } = refs;
    const client = await pool.connect();
    try {
      await client.query("begin");
      const reg = await registerAsset(client, {
        kind: r.kind, originalName: job.originalName, mime: r.mime, bytes: r.bytes, width: r.width, height: r.height, durationS: r.durationS,
        sha256: r.sha256, storageRef: main!, derivedRefs, tags: job.tags, caption: job.caption, rights: job.rights, keep: job.keep,
        containsPerson: job.containsPerson, voiceCloneReference: job.voiceClone,
      });
      assetId = reg.asset.id;
      duplicate = reg.duplicate;
      await markDone(client, job.id, assetId);
      await client.query("commit");
    } catch (e) {
      await client.query("rollback").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  } catch (err) {
    // Nothing was registered (the transaction is all-or-nothing), so this run's output can go.
    await rm(dest, { recursive: true, force: true }).catch(() => undefined); // cleanup must not hide the real failure
    if (err instanceof AssetRefused || err instanceof IngestRefused) {
      await rm(src, { force: true });
      await markRejected(pool, job.id, err.message);
      await recordAudit(pool, "asset.upload_refused", { job: job.id, kind: job.kind });
    } else if (await exists(src) && job.attempts < MAX_INGEST_TRIES) {
      await requeueJob(pool, job.id); // a transient failure before the file was touched: try again
    } else if (await exists(src)) {
      await rm(src, { force: true });
      await markRejected(pool, job.id, "Could not be processed after several tries. Upload it again.");
      await recordAudit(pool, "asset.upload_refused", { job: job.id, kind: job.kind });
    } else {
      await markRejected(pool, job.id, INTERRUPTED);
      await recordAudit(pool, "asset.upload_refused", { job: job.id, kind: job.kind });
    }
    return { ran: true };
  }
  if (duplicate) await rm(dest, { recursive: true, force: true }).catch(() => undefined); // the first copy's files stay
  await recordAudit(pool, "asset.added", { job: job.id, kind: job.kind, assetId, duplicate }).catch(() => undefined);
  return { ran: true };
}
