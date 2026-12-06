import type pg from "pg";
import { actorProblem, ACTOR_REASON, type GateActor } from "@/server/core/approvals";
import { puppetProblem } from "@/server/animi/puppet-for";
import { isAnimiStyle } from "@/server/animi/jobs";
import { filmStyle, hasLookGate, isBlender, isWide, parseFilmRequest, type FilmRequest } from "@/server/core/film-form";
import { KnownFailure } from "@/server/core/paid-call";
import { approvalReaders } from "@/server/db/approval-readers";
import type { FilmBrief } from "@/server/mango/prompts";
import { recordAudit } from "@/server/db/audit";
import { getClaudeCodeStatus } from "@/server/db/claude-code";
import { createFilm } from "@/server/db/films";
import { loadKeyring } from "@/server/db/master-key";
import { advanceVideo, type EnqueueOnly } from "@/server/db/pipeline";
import { film3dProblem } from "@/server/db/worker-film3d";
import { loadEngineSwitch, loadFilmStopInr } from "@/server/db/system-settings";
import { createVideoRow, type VideoFormat, type VideoLanguage } from "@/server/db/videos";
import { loadVoiceChoices } from "@/server/db/voice-profiles";
import { createVoiceFor } from "@/worker/stages/voice-for";

// SAFETY: the one place a Mango film is started, called only by the New video form. A film row lets the worker spend on
// the film, so nothing else makes one: no schedule, idea, series, sweep or API token.

export interface FilmChecks {
  /** Why no voice can be used for this film, or null. Reserves and pays nothing. */
  voiceProblem(lang: VideoLanguage, format: VideoFormat): Promise<string | null>;
  /** Why the voice profile the owner chose cannot be used, or null. Absent in a fake that never picks one. */
  voiceChoiceProblem?(name: string): Promise<string | null>;
}

const realChecks = (db: pg.Pool): FilmChecks => ({
  async voiceChoiceProblem(name) {
    const v = await loadVoiceChoices(db);
    if (v.defaultName === null) return "A voice profile can only be chosen when narration comes from VoiceStudio.";
    return v.profiles.some((p) => p.name === name) ? null : "That voice is not in VoiceStudio. Reload the page and pick one from the list.";
  },
  async voiceProblem(lang, format) {
    try {
      // The voice is only built, then dropped: nothing is spoken, reserved or paid. The local voices still need a scope named
      // to be built, so the films' own template is named (the film's voice step uses the video's real scopes).
      await createVoiceFor(db, () => loadKeyring())({ lang, format, kind: "mango", budgetScopes: ["video:mango"] });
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

type Made = { ok: true; videoId: string } | { ok: false; message: string };

/**
 * The answer for a form that already made its film: that film when the same thing is asked again (a double submit). Asked
 * for something else (the Back button can bring a used form back), it is refused, never turned into the earlier film.
 */
async function existing(db: pg.Pool, requestId: string, brief: FilmBrief): Promise<Made | null> {
  const row = (await db.query<{ video_id: string; brief: FilmBrief }>("select video_id, brief from films where request_id = $1", [requestId])).rows[0];
  if (!row) return null;
  const asked = (b: FilmBrief) => JSON.stringify([b.topic, b.size, b.seconds, b.lang, b.notes ?? "", filmStyle(b.style)?.id, b.slowerPct ?? 0, b.shape ?? "", b.niche ?? "", b.theme ?? "", b.voice ?? "", b.hook ? [b.hook.text, b.hook.textEn ?? "", b.hook.formula] : "", b.checkPictures ?? false]);
  return asked(row.brief) === asked(brief) ? { ok: true, videoId: row.video_id } : { ok: false, message: "This form was already used for another film. Reload the page to start a new one." };
}

export async function startFilm(db: pg.Pool, queue: EnqueueOnly, actor: GateActor, input: FilmRequest, checks: FilmChecks = realChecks(db)): Promise<{ ok: true; videoId: string } | { ok: false; message: string }> {
  if (actorProblem(actor)) return { ok: false, message: ACTOR_REASON };
  const parsed = parseFilmRequest(input);
  if (!parsed.ok) return parsed;
  const { channelId, requestId, ...brief } = parsed.value;
  const made = await existing(db, requestId, brief);
  if (made) return made;
  const format: VideoFormat = isWide(brief.size) ? "long" : "short";
  // A Blender film is refused before anything is made or spent when this computer cannot draw it. A browser cartoon film
  // is asked of its drawer as it starts, before anything is spent.
  const blocked = (await filmBlocker(db)) ?? (isBlender(brief.style) ? await film3dProblem(db) : null) ?? (isAnimiStyle(brief.style) ? await puppetProblem(db) : null) ?? (await checks.voiceProblem(brief.lang, format)) ?? (brief.voice ? await checks.voiceChoiceProblem?.(brief.voice) ?? null : null);
  if (blocked) return { ok: false, message: blocked };
  if (channelId !== null && !(await db.query("select 1 from youtube_channels where channel_id = $1 and status = 'connected'", [channelId])).rowCount) return { ok: false, message: "That channel is not connected." };
  const limit = await loadFilmStopInr(db);

  // The video and its film row are made together: a Mango video without one is never worked on.
  const client = await db.connect();
  let videoId: string;
  try {
    await client.query("begin");
    videoId = (await createVideoRow(client, { format, kind: "mango", language: brief.lang, topic: brief.topic, notes: brief.notes ?? null, channelId })).id;
    await createFilm(client, videoId, brief, limit, requestId, { reviewFrames: hasLookGate(brief) });
    await recordAudit(client, "video.created", { videoId, language: brief.lang, kind: "mango", format, sessionId: actor.sessionId });
    await client.query("commit");
  } catch (e) {
    await client.query("rollback").catch(() => undefined);
    // Two submits at once: the other one won, and its film is this submit's film.
    const won = (e as { code?: string }).code === "23505" ? await existing(db, requestId, brief) : null;
    if (won) return won;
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
