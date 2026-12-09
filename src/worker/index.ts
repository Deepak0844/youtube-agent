import { fileURLToPath } from "node:url";
import { holdSingleWorkerLock } from "@/server/db/child-processes";
import { createPool } from "@/server/db/pool";
import { advanceAll } from "@/server/db/pipeline";
import { autoSeoSweep } from "@/server/db/seo";
import { approvalReaders } from "@/server/db/approval-readers";
import { dryRunRefusal } from "@/server/db/dry-run-guard";
import type { ChildRegistry } from "@/server/render/child";
import { productionHandlers, workerHooksFor, type StageHandlers } from "./handlers";
import { loadKeyring } from "@/server/db/master-key";
import { readShortFile } from "@/server/db/instagram-posts";
import { notifyTransition, type NotifySend } from "@/server/db/notify";
import { defaultMetaHttp } from "@/server/net/meta-http";
import { createInstagramClient } from "@/server/providers/instagram/client";
import { createFakeInstagram } from "@/server/providers/instagram/fake";
import { openPublicFile } from "@/server/providers/instagram/tunnel";
import { realNotifyPorts } from "@/server/wiring/notify-ports";
import { startInstagramLoop } from "./instagram-loop";
import { createFakeUploader } from "@/server/providers/uploader/fake";
import { youtubeStore } from "@/server/db/youtube-store";
import { createYouTubeUploader } from "@/server/providers/uploader/youtube";
import { throttledCommentSync } from "@/server/db/comments";
import { pullAnalytics, pullMessage } from "@/server/db/analytics";
import { runCompetitorsJob, throttledResearchPurge } from "@/server/db/research";
import { runOptimizer, runWeeklyReview } from "@/server/db/insights";
import { refreshChannelDescription } from "@/server/db/channel-description";
import { evidenceDeps } from "@/server/db/idea-evidence";
import { runIdeaResearch } from "@/server/db/idea-research";
import { createInsightsModel } from "@/server/db/insights-model";
import { defaultModelDeps } from "@/server/llm/default-deps";
import { throttledScheduler } from "@/server/db/scheduler";
import { defaultGoogleHttp } from "@/server/db/youtube-channels";
import { throttledBackup } from "@/server/db/backup";
import { throttledFxRate } from "@/server/db/fx-rate";
import { throttledRetention } from "@/server/db/retention";
import { runNextCutout } from "@/server/db/cutout-runner";
import { saveWorkerToolChecks } from "@/server/db/worker-tool-checks";
import { saveFilm3dCheck } from "@/server/db/worker-film3d";
import { blenderRenderer } from "@/server/mango/blender-renderer";
import { helperFromEnv } from "@/server/mango/renderer";
import { runChild } from "@/server/render/child";
import { selectRunner, usesRenderService } from "@/server/providers/renderer/container-runner";
import { selectBox } from "@/server/box/client";
import { runToolChecks } from "@/server/render/tool-check";
import { storageRoot } from "@/server/storage/paths";
import { startRuntime, type WorkerOptions } from "./runtime";

// Retain startWorker(log) for existing callers, alongside the runtime options interface.
export function startWorker(opts: WorkerOptions | ((message: string) => void) = {}) {
  return startRuntime(typeof opts === "function" ? { log: opts } : opts);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const log = (line: string) => process.stdout.write(`${line}\n`);
  const insightsModel = (p: ReturnType<typeof createPool>) => createInsightsModel(p, () => defaultModelDeps(p, () => loadKeyring()));
  if (!process.env.DATABASE_URL || !process.env.REDIS_URL) {
    const missing = !process.env.DATABASE_URL ? "DATABASE_URL" : "REDIS_URL";
    process.stderr.write(`${missing} is not set; configure .env.local before starting the worker\n`);
    process.exitCode = 1;
  } else {
    const pool = createPool(process.env.DATABASE_URL);
    void (async () => {
      // One worker per database: a second one would mark the first one's live film as killed and run its uploads twice.
      const single = await holdSingleWorkerLock(pool).catch((e: unknown) => {
        process.stderr.write(`The database could not be reached (${e instanceof Error ? e.message : "error"}).\n`);
        process.exit(1);
      });
      if (!single) {
        process.stderr.write("Another worker is already running against this database. Stop it first.\n");
        process.exitCode = 1;
        await pool.end().catch(() => undefined);
        return;
      }
      // Fake providers only on an explicit opt-in that passes the guard; a refused opt-in stops the worker (no silent fallback).
      let handlers: StageHandlers | ((env: { childRegistry: ChildRegistry; workerId: string }) => StageHandlers) = (env) => productionHandlers(pool, env);
      if (process.env.ENGINE_DRY_RUN === "1") {
        const refusal = await dryRunRefusal(pool, process.env).catch((e: unknown) => `The dry run guard could not check the database (${e instanceof Error ? e.message : "error"}).`);
        if (refusal) {
          process.stderr.write(`${refusal}\n`);
          process.exitCode = 1;
          await pool.end().catch(() => undefined);
          return;
        }
        // Fake uploader and Instagram only (tests): no stage runs, so no film is ever made or paid for.
        log("ENGINE_DRY_RUN=1: fake uploader and Instagram; no stage runs");
        handlers = {};
      }
      // Report Docker and the render image so a web app without Docker access (compose) can show them. Never blocks or throws.
      const toolOpts = usesRenderService(process.env) ? { runner: selectRunner(process.env, { storageRoot: storageRoot(), docker: { runChild: (spec) => runChild(spec) } }) } : {}; // compose: ask the render service, not a local docker
      const reportTools = () => void runToolChecks(toolOpts).then((c) => saveWorkerToolChecks(pool, c)).catch(() => undefined);
      reportTools();
      setInterval(reportTools, 10 * 60_000).unref();
      // Whether this computer can draw 3D films now, for the New video form. Only this process can reach the Mac helper.
      const threeD = blenderRenderer({ root: storageRoot(), helper: helperFromEnv(process.env), runner: selectRunner(process.env, { storageRoot: storageRoot(), docker: { runChild: (spec) => runChild(spec) } }) });
      const report3d = () => void threeD.ready().then((why) => saveFilm3dCheck(pool, why)).catch(() => undefined);
      report3d();
      setInterval(report3d, 30_000).unref();
      const hooks = workerHooksFor(pool, process.env);
      // First metadata draft after render: only the real worker does it (a dry run has no model), and tests that boot the
      // runtime directly never do, so their stage counts stay as they are.
      if (process.env.ENGINE_DRY_RUN !== "1") {
        // A film box a stopped worker left behind would run on: removed before any film starts.
        await selectBox(process.env, storageRoot()).sweep().catch(() => undefined);
        // Asset retention: at most once every 6 h, in the background (it never throws and never blocks the loop).
        const retentionTick = throttledRetention(pool, storageRoot());
        // Comment sync: read only, at most once every 6 h; drafts it queues wait held for the owner. Posting is never done here.
        let syncTick: (() => Promise<void>) | undefined;
        // Scheduler (Phase 6): daily analytics pull (read only). Other jobs join as their pieces land.
        let scheduleTick: (() => Promise<void>) | undefined;
        let purgeTick: (() => Promise<void>) | undefined;
        // Backups (Phase 9): a database dump and a storage archive every 6 hours (an hour after a failure), one at a time. Asks the database at most every few minutes.
        let backupTick: (() => Promise<void>) | undefined;
        // The rupee rate: once a day from 09:00 IST, from a free public rate service (no AI, no browser); a failure keeps the last rate and retries in an hour.
        let fxTick: (() => Promise<void>) | undefined;
        // Cut-outs (Phase 8): picture cut-outs the owner asked for, one at a time, in the background (the model runs in its own process).
        let cutoutBusy = false;
        const cutoutTick = () => {
          if (cutoutBusy) return;
          cutoutBusy = true;
          void runNextCutout(pool, { root: storageRoot(), ingest: { runChild: (spec) => runChild(spec) } })
            .catch(() => undefined)
            .finally(() => { cutoutBusy = false; });
        };
        hooks.advanceAll = async (p, queue, readers, send) => {
          const r = await advanceAll(p, queue, readers, { send });
          await autoSeoSweep(p, queue).catch(() => undefined);
          void retentionTick();
          syncTick ??= throttledCommentSync(p, loadKeyring, defaultGoogleHttp, queue);
          void syncTick();
          scheduleTick ??= throttledScheduler(
            p,
            {
              analytics: async () => pullMessage(await pullAnalytics(p, loadKeyring, defaultGoogleHttp, { kind: "worker" })),
              // One paid text call per job and period through the paid-call path; with no priced "Titles and insights" model it
              // skips quietly (numbers only for the review).
              weekly_review: async () => (await runWeeklyReview(p, insightsModel(p), { kind: "worker" }, { send })).message,
              optimizer: async () => (await runOptimizer(p, insightsModel(p), { kind: "worker" })).message,
              // Idea researcher: one capped model call over our own data, nothing fetched; adds proposed ideas only. Skips quietly with no
              // priced "Titles and insights" model or at a spend limit.
              research: async () => (await runIdeaResearch(p, insightsModel(p), { kind: "worker" }, { evidence: (ch) => evidenceDeps(p, loadKeyring, defaultGoogleHttp, ch), refreshDescription: (id) => refreshChannelDescription(p, loadKeyring, defaultGoogleHttp, id, { sessionId: null }) })).message,
              // Research (read only): competitor stats, quota guarded; also deletes research rows older than 30 days.
              competitors: () => runCompetitorsJob(p, loadKeyring, defaultGoogleHttp),
            },
            send,
          );
          void scheduleTick();
          purgeTick ??= throttledResearchPurge(p);
          void purgeTick();
          backupTick ??= throttledBackup(p);
          void backupTick();
          fxTick ??= throttledFxRate(p);
          void fxTick();
          cutoutTick();
          return r;
        };
      }
      // Approved uploads: the fake only in a guarded dry run. Otherwise the real YouTube uploader, which still sends nothing unless the
      // job-time checks pass (kill switch off, channel connected and confirmed, approval and file hash intact).
      const uploader = process.env.ENGINE_DRY_RUN === "1" ? createFakeUploader({ pool }) : createYouTubeUploader({ store: youtubeStore(pool, loadKeyring) });
      const worker = startWorker({ log, pool, handlers, readers: approvalReaders, ingest: true, hooks, uploader });
      // Instagram posts: the owner's Post now and saved schedules, run once a minute. A dry run never reaches Meta.
      const igSend: NotifySend = async (e) => notifyTransition(pool, await realNotifyPorts(pool), e);
      const instagram = startInstagramLoop({
        pool, ring: loadKeyring, root: storageRoot(), notify: igSend, log,
        client: process.env.ENGINE_DRY_RUN === "1" ? createFakeInstagram() : createInstagramClient(),
        openPublicFile: (files) => openPublicFile(files),
        readShort: (videoId) => readShortFile(pool, storageRoot(), videoId),
        http: process.env.ENGINE_DRY_RUN === "1" ? async () => { throw new Error("dry run: no Meta calls"); } : defaultMetaHttp, // a throw never forces a reconnect
      });
      let exiting = false;
      const shutdown = () => {
        if (exiting) return;
        exiting = true;
        // The single-worker lock holds a pool connection: it goes back first, or the pool's close waits for it until the deadline.
        void single.release().then(() => Promise.all([worker.stop(), instagram.stop()])).then(() => process.exit(0), () => process.exit(1));
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
      // A failed start (the database not reachable) must end the process, so Docker starts it again: the Instagram loop's
      // timer would otherwise keep it alive doing nothing.
      void worker.ready.catch(async () => {
        await Promise.allSettled([worker.stop(), instagram.stop()]);
        process.exit(1);
      });
    })();
  }
}
