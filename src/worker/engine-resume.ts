import type pg from "pg";
import { dueLimitRuns, markResumed, unmarkResumed } from "@/server/db/engine-runs";
import { rerunStage, NO_DECISIONS, type EnqueueOnly, type PipelineReaders } from "@/server/db/pipeline";
import type { StageName } from "@/server/core/pipeline-plan";

// The engine's pause-and-resume (ADR 0015): a step stopped by the Claude usage limit failed with EngineLimitError (a known
// failure, so the retry sweep leaves it alone). Once its resume time has passed, this queues the same step again through the
// normal rerun path. Each paused run is claimed once (markResumed), so two sweeps never queue it twice; a video that is no
// longer live, or a step that cannot run again, is simply left as it is.

/** rerunStage's refusals: the step cannot or need not run again, so there is nothing to resume. */
const REFUSED = /^(video is |stage .+ is not on this video's route|cannot_rerun_while_job_active|run the earlier stage first|nothing changed since)/;

export async function resumeLimitedSteps(db: pg.Pool, queue: EnqueueOnly, readers: PipelineReaders = NO_DECISIONS, now: Date = new Date()): Promise<number> {
  let queued = 0;
  for (const due of await dueLimitRuns(db, now)) {
    if (!(await markResumed(db, due.runId))) continue;
    try {
      const row = (await db.query<{ name: string }>("select name from stage_runs where id = $1 and video_id = $2", [due.stageRunId, due.videoId])).rows[0];
      if (!row) continue;
      const r = await rerunStage(db, queue, due.videoId, row.name as StageName, readers);
      if (r.enqueued.length + r.enqueueFailed.length > 0) queued += 1;
      else if (r.held) await unmarkResumed(db, due.runId); // held back by the breaker: try again at a later sweep
    } catch (e) {
      // Not live any more, already running, or nothing to redo: nothing to resume. Anything else (a database blip) gives
      // the run back, so the next sweep tries again instead of leaving the film paused for ever.
      if (!(e instanceof Error && REFUSED.test(e.message))) await unmarkResumed(db, due.runId).catch(() => undefined);
    }
  }
  return queued;
}
