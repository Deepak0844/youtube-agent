import type pg from "pg";
import { rankBlocks, type PostingTimes } from "@/server/core/posting-times";
import type { Keyring } from "@/server/core/vault-crypto";
import { searchShorts } from "./research";
import { getSetting, setSessionSettings } from "./settings";
import type { GoogleHttp } from "./youtube-channels";

export const loadPostingTimes = async (db: pg.Pool): Promise<PostingTimes | null> => (await getSetting(db, "posting.times")) as PostingTimes | null;

const save = (db: pg.Pool, key: "posting.search_words" | "posting.times", value: unknown) => setSessionSettings(db, [{ key, value }], async () => {});

export const loadSearchWords = async (db: pg.Pool): Promise<string[]> => (await getSetting(db, "posting.search_words")) as string[];

/** Blank boxes are dropped. False (nothing saved) when a word is too short or too long. */
export async function saveSearchWords(db: pg.Pool, words: readonly string[]): Promise<boolean> {
  const kept = words.map((w) => w.trim()).filter(Boolean);
  if (kept.length > 3 || kept.some((w) => w.length < 3 || w.length > 80)) return false;
  await save(db, "posting.search_words", kept);
  return true;
}

/** One counted YouTube search per saved word. Any failure writes nothing, so the last good times stay. */
export async function refreshPostingTimes(db: pg.Pool, ring: Keyring | (() => Keyring), http: GoogleHttp, now: Date = new Date()): Promise<{ ok: true; times: PostingTimes } | { ok: false; reason: string }> {
  const words = (await getSetting(db, "posting.search_words")) as string[];
  if (words.length === 0) return { ok: false, reason: "Save at least one search word first." };
  const { rows } = await db.query<{ id: string; default_language: string }>("select id, default_language from youtube_channels where status = 'connected' order by created_at, id limit 1");
  const ch = rows[0];
  if (!ch) return { ok: false, reason: "Connect a YouTube channel first." };
  const videos = [];
  for (const word of words) {
    const r = await searchShorts(db, ring, http, ch.id, word, ch.default_language.split("-")[0] || "en", false, now, 50);
    if (!r.ok) return r;
    videos.push(...r.videos);
  }
  const times: PostingTimes = { refreshedAt: now.toISOString(), ...rankBlocks(videos, now) };
  await save(db, "posting.times", times);
  return { ok: true, times };
}
