import type pg from "pg";
import { actorProblem, ACTOR_REASON, type GateActor } from "@/server/core/approvals";
import { filmUsedInr, nextFilmLimit } from "@/server/core/film-view";
import { LeaseLostError } from "@/server/core/paid-call";
import { recordAudit } from "@/server/db/audit";
import { atomic, type Claim, type Db } from "@/server/db/stages";
import { loadInrRate } from "@/server/db/system-settings";
import type { AlsoLang } from "@/server/core/film-form";
import type { FilmBrief } from "@/server/mango/prompts";
import { newFilmState, type FilmState } from "@/server/mango/steps";

// A film's own row (migration 0118): what was asked for, how far it is, and what it has used. Only the New video form
// creates one. The state is written only by the worker that holds the film's stage.

export type { AlsoLang };
/** What a language version starts from: its main film's approved plan, taken when the owner approved that film. */
export interface FilmSeed { lines: unknown; treatment: string; facts: string; turns: { name: string; text: string } | null; texts: Record<string, string> }

export interface FilmRow {
  videoId: string;
  brief: FilmBrief;
  state: FilmState;
  requestId: string;
  limitInr: number;
  /** What the film has used, including a run still going. Above state.spentUsd only after a crash. */
  liveUsd: number;
  /** The film this one is a language version of, or null. */
  sourceVideoId: string | null;
  also: AlsoLang[];
  seed: FilmSeed | null;
}

export async function createFilm(db: Db, videoId: string, brief: FilmBrief, limitInr: number, requestId: string, o: { reviewFrames?: boolean; also?: AlsoLang[]; sourceVideoId?: string; seed?: FilmSeed } = {}): Promise<void> {
  await db.query("insert into films (video_id, brief, state, request_id, limit_inr, also, source_video_id, seed) values ($1, $2::jsonb, $3::jsonb, $4, $5, $6::jsonb, $7, $8::jsonb)", [videoId, JSON.stringify(brief), JSON.stringify(newFilmState(brief, o)), requestId, limitInr, JSON.stringify(o.also ?? []), o.sourceVideoId ?? null, o.seed ? JSON.stringify(o.seed) : null]);
}

export async function loadFilm(db: Db, videoId: string): Promise<FilmRow | null> {
  const r = await db.query<{ video_id: string; brief: FilmBrief; state: FilmState; request_id: string; limit_inr: number; live_usd: string; source_video_id: string | null; also: AlsoLang[]; seed: FilmSeed | null }>(
    "select video_id, brief, state, request_id, limit_inr, live_usd, source_video_id, also, seed from films where video_id = $1",
    [videoId],
  );
  const x = r.rows[0];
  return x ? { videoId: x.video_id, brief: x.brief, state: x.state, requestId: x.request_id, limitInr: x.limit_inr, liveUsd: Number(x.live_usd), sourceVideoId: x.source_video_id, also: x.also, seed: x.seed } : null;
}

/**
 * Saves the progress, and sets the live spend to the saved total. Only for the worker that holds this film's stage.
 * A cancel request does not block it: what was spent must still be written.
 */
export async function saveFilmState(db: Db, claim: Claim, videoId: string, state: FilmState): Promise<void> {
  const r = await db.query(
    `update films f set state = $5::jsonb, live_usd = $6, updated_at = now()
      where f.video_id = $4 and exists (select 1 from stage_runs s where s.id = $1 and s.video_id = f.video_id
        and s.status = 'running' and s.fence = $2 and s.lease_owner = $3 and s.lease_until > clock_timestamp())`,
    [claim.stageRunId, claim.fence, claim.workerId, videoId, JSON.stringify(state), state.spentUsd],
  );
  if (r.rowCount !== 1) throw new LeaseLostError(`film:${claim.stageRunId}`);
}

/** What a running film has used so far. It only rises. */
export async function recordLiveSpend(db: Db, videoId: string, usd: number): Promise<void> {
  if (!Number.isFinite(usd) || usd < 0) throw new RangeError("the film's spend must be a number of dollars");
  await db.query("update films set live_usd = greatest(live_usd, $2::numeric), updated_at = now() where video_id = $1", [videoId, usd]);
}

/** When the film's last AI run ended, or null. */
export async function lastFilmRunEnd(db: Db, videoId: string): Promise<Date | null> {
  const r = await db.query<{ at: Date | null }>("select max(ended_at) as at from engine_runs where video_id = $1", [videoId]);
  return r.rows[0]?.at ?? null;
}

/** "Allow more": gives one film room for `addInr` more, once for the limit the owner saw (two clicks add once). */
export async function raiseFilmLimit(db: pg.Pool, videoId: string, expectedInr: number, addInr: number, actor: GateActor): Promise<{ ok: boolean; message: string }> {
  if (actorProblem(actor)) return { ok: false, message: ACTOR_REASON };
  const tooHigh = { ok: false, message: "A film's limit can be at most ₹5000." };
  if (!Number.isInteger(addInr) || addInr <= 0 || !Number.isInteger(expectedInr) || expectedInr + addInr > 5000) return tooHigh;
  const rate = await loadInrRate(db);
  return atomic(db, async (q) => {
    const film = await q.query<{ live_usd: string; spent_usd: string | null; reload_usd: string | null }>("select live_usd, state->>'spentUsd' as spent_usd, state->>'reloadUsd' as reload_usd from films where video_id = $1 and limit_inr = $2 for update", [videoId, expectedInr]);
    const row = film.rows[0];
    if (!row) return { ok: false, message: "The limit changed while you were looking. Reload the page." };
    const to = nextFilmLimit(expectedInr, filmUsedInr(Number(row.live_usd), Number(row.spent_usd ?? 0), rate) + Math.ceil(Number(row.reload_usd ?? 0) * rate), addInr);
    if (to > 5000) return tooHigh;
    await q.query("update films set limit_inr = $2, updated_at = now() where video_id = $1", [videoId, to]);
    await recordAudit(q as pg.PoolClient, "film.limit_raised", { videoId, from: expectedInr, to, sessionId: actor.sessionId });
    return { ok: true, message: `This film may now use up to about ₹${to}.` };
  });
}
