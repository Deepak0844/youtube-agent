import type pg from "pg";
import { actorProblem, ACTOR_REASON, type GateActor } from "@/server/core/approvals";
import { parseFilmRequest, type FilmRequest } from "@/server/core/film-form";
import { KnownFailure } from "@/server/core/paid-call";
import { approvalReaders } from "@/server/db/approval-readers";
import { recordAudit } from "@/server/db/audit";
import { getClaudeCodeStatus } from "@/server/db/claude-code";
import { createFilm } from "@/server/db/films";
import { loadKeyring } from "@/server/db/master-key";
import { advanceVideo, type EnqueueOnly } from "@/server/db/pipeline";
import { loadEngineSwitch, loadFilmStopInr } from "@/server/db/system-settings";
import { createVideoRow, type VideoFormat, type VideoLanguage } from "@/server/db/videos";
import { createVoiceFor } from "@/worker/stages/voice-for";

// SAFETY: the one place a Mango film is started, called only by the New video form. A film row lets the worker spend on
// the film, so nothing else makes one: no schedule, idea, series, sweep or API token.

export interface FilmChecks {
  /** Why no voice can be used for this film, or null. Reserves and pays nothing. */
  voiceProblem(lang: VideoLanguage, format: VideoFormat): Promise<string | null>;
}

const realChecks = (db: pg.Pool): FilmChecks => ({
  async voiceProblem(lang, format) {
    try {
      await createVoiceFor(db, () => loadKeyring())({ lang, format, kind: "mango", budgetScopes: [] });
      return null;
    } catch (e) {
      if (e instanceof KnownFailure) return e.message;
      throw e;
    }
  },
});

/** Why a film could not start now, or null. The form shows it before the owner types anything. */
export async function filmBlocker(db: pg.Pool): Promise<string | null> {
  if (!(await loadEngineSwitch(db))) return "The film engine is switched off. Turn it on in Settings → System.";
  const claude = (await getClaudeCodeStatus(db)).last?.result;
  if (claude === "not_logged_in") return "Claude is not signed in. Open Settings → Models, press Connect Claude, then try again.";
  if (claude === "not_found") return "Claude Code is not installed where the studio runs, so no film can be made.";
  return null;
}

const existing = async (db: pg.Pool, requestId: string): Promise<string | null> =>
  (await db.query<{ video_id: string }>("select video_id from films where request_id = $1", [requestId])).rows[0]?.video_id ?? null;

export async function startFilm(db: pg.Pool, queue: EnqueueOnly, actor: GateActor, input: FilmRequest, checks: FilmChecks = realChecks(db)): Promise<{ ok: true; videoId: string } | { ok: false; message: string }> {
  if (actorProblem(actor)) return { ok: false, message: ACTOR_REASON };
  const parsed = parseFilmRequest(input);
  if (!parsed.ok) return parsed;
  const { channelId, requestId, ...brief } = parsed.value;
  // A repeat of a submit that already made its film gets that film.
  const made = await existing(db, requestId);
  if (made) return { ok: true, videoId: made };
  const format: VideoFormat = brief.size === "1920x1080" ? "long" : "short";
  const blocked = (await filmBlocker(db)) ?? (await checks.voiceProblem(brief.lang, format));
  if (blocked) return { ok: false, message: blocked };
  if (channelId !== null && !(await db.query("select 1 from youtube_channels where channel_id = $1 and status = 'connected'", [channelId])).rowCount) return { ok: false, message: "That channel is not connected." };
  const limit = await loadFilmStopInr(db);

  // The video and its film row are made together: a Mango video without one is never worked on.
  const client = await db.connect();
  let videoId: string;
  try {
    await client.query("begin");
    videoId = (await createVideoRow(client, { format, kind: "mango", language: brief.lang, topic: brief.topic, notes: brief.notes ?? null, channelId })).id;
    await createFilm(client, videoId, brief, limit, requestId);
    await recordAudit(client, "video.created", { videoId, language: brief.lang, kind: "mango", format, sessionId: actor.sessionId });
    await client.query("commit");
  } catch (e) {
    await client.query("rollback").catch(() => undefined);
    // Two submits at once: the other one won, and its film is this submit's film.
    const won = (e as { code?: string }).code === "23505" ? await existing(db, requestId) : null;
    if (won) return { ok: true, videoId: won };
    throw e;
  } finally {
    client.release();
  }
  try {
    await advanceVideo(db, queue, videoId, approvalReaders);
  } catch {
    /* best effort: the worker's sweep starts it */
  }
  return { ok: true, videoId };
}
