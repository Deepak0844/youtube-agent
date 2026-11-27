import type pg from "pg";
import type { LemoChoices } from "@/server/core/lemo";
import { createVideoRow } from "./videos";

export interface LemoFilm extends LemoChoices {
  videoId: string;
  capInr: number;
  voiceMicroUsd: number;
  voiceTokenHash: Buffer | null;
  filmSha256: string | null;
}

/** The video row (a tall film is a Short, a wide one a long video, so it gets a thumbnail step) and its film choices, in one transaction. Nothing runs yet. */
export async function createLemoVideo(db: pg.Pool, i: { topic: string; notes: string | null; channelId: string | null; choices: LemoChoices }): Promise<string> {
  const c = i.choices;
  const client = await db.connect();
  try {
    await client.query("begin");
    const video = await createVideoRow(client, { format: c.shape === "tall" ? "short" : "long", kind: "lemo", language: c.language, topic: i.topic, notes: i.notes, channelId: i.channelId });
    await client.query(
      "insert into lemo_films (video_id, style, shape, language, voice_provider, voice, music, model, effort) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [video.id, c.style, c.shape, c.language, c.voiceProvider, c.voice, c.music, c.model, c.effort],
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
    videoId: x.video_id, style: x.style, shape: x.shape, language: x.language, voiceProvider: x.voice_provider, voice: x.voice, music: x.music, model: x.model, effort: x.effort,
    capInr: x.cap_inr, voiceMicroUsd: Number(x.voice_micro_usd), voiceTokenHash: x.voice_token_hash, filmSha256: x.film_sha256,
  };
}
