import { randomBytes } from "node:crypto";
import type pg from "pg";
import { hashesEqual, hashToken } from "@/server/core/api-token";
import { LEMO_CAP_INR, type LemoChoices } from "@/server/core/lemo";
import { YOU_BUILD_CAP_INR } from "@/server/core/you-build";
import { createVideoRow } from "./videos";

export interface LemoFilm extends LemoChoices {
  videoId: string;
  capInr: number;
  voiceMicroUsd: number;
  voiceTokenHash: Buffer | null;
  filmSha256: string | null;
  /** the Claude session the app last saw for this film, and the most it has seen it use (US dollars) */
  sessionId: string | null;
  sessionUsd: number;
}

/** The video row (a tall film is a Short, a wide one a long video, so it gets a thumbnail step) and its film choices, in one transaction. Nothing runs yet. */
export async function createLemoVideo(db: pg.Pool, i: { topic: string; notes: string | null; channelId: string | null; choices: LemoChoices; handsOff?: boolean }): Promise<string> {
  const c = i.choices;
  const client = await db.connect();
  try {
    await client.query("begin");
    const video = await createVideoRow(client, { format: c.shape === "tall" ? "short" : "long", kind: "lemo", language: c.language, topic: i.topic, notes: i.notes, channelId: i.channelId });
    await client.query(
      "insert into lemo_films (video_id, style, shape, language, voice_provider, voice, music, model, effort, max_seconds, hands_off, video_type, cap_inr) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
      [video.id, c.style, c.shape, c.language, c.voiceProvider, c.voice, c.music, c.model, c.effort, Number(c.length), i.handsOff ?? false, c.videoType, c.videoType === "you_build" ? YOU_BUILD_CAP_INR : LEMO_CAP_INR],
    );
    await client.query("commit");
    return video.id;
  } catch (e) {
    await client.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

export async function getLemoFilm(db: Pick<pg.Pool, "query">, videoId: string): Promise<LemoFilm | null> {
  const x = (await db.query("select * from lemo_films where video_id = $1", [videoId])).rows[0];
  if (!x) return null;
  return {
    videoId: x.video_id, style: x.style, shape: x.shape, language: x.language, voiceProvider: x.voice_provider, voice: x.voice, music: x.music, model: x.model, effort: x.effort, length: String(x.max_seconds) as LemoFilm["length"], videoType: x.video_type,
    capInr: x.cap_inr, voiceMicroUsd: Number(x.voice_micro_usd), voiceTokenHash: x.voice_token_hash, filmSha256: x.film_sha256, sessionId: x.session_id, sessionUsd: Number(x.session_usd_micro) / 1e6,
  };
}

/** Keeps what the helper says about the film's session. The cost only ever goes up here: the files it is read from can shrink or vanish. */
export async function noteSession(db: Pick<pg.Pool, "query">, videoId: string, state: { sessionId: string | null; costUsd: number | null } | null | undefined): Promise<void> {
  if (!state?.sessionId) return;
  await db.query("update lemo_films set session_id = $2, session_usd_micro = greatest(session_usd_micro, $3) where video_id = $1", [videoId, state.sessionId, Math.round((state.costUsd ?? 0) * 1e6)]);
}

/**
 * A secret for one film's session, so `./lemo-voice` can ask for that film's lines and nothing else. It is not an API token: it has no scopes
 * and no name, and only its hash is stored. A new session replaces it.
 */
export async function issueVoiceToken(db: pg.Pool, videoId: string): Promise<string> {
  const secret = `${videoId}.${randomBytes(32).toString("base64url")}`;
  await db.query("update lemo_films set voice_token_hash = $2 where video_id = $1", [videoId, hashToken(secret)]);
  return secret;
}

/** The video this secret belongs to, or null (wrong, replaced, or the video was cancelled). Compared in constant time. */
export async function videoForVoiceToken(db: pg.Pool, secret: string): Promise<string | null> {
  const videoId = secret.slice(0, 36);
  if (!/^[0-9a-f-]{36}$/.test(videoId)) return null;
  const x = (await db.query<{ voice_token_hash: Buffer | null }>("select f.voice_token_hash from lemo_films f join videos v on v.id = f.video_id where f.video_id = $1 and v.status <> 'cancelled'", [videoId])).rows[0];
  const presented = hashToken(secret);
  return x?.voice_token_hash && hashesEqual(presented, x.voice_token_hash) ? videoId : null;
}
