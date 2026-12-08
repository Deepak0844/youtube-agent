// When recent similar Shorts were posted, ranked by views per subscriber in 2-hour blocks of India time. Pure: no IO.
// It shows when good Shorts went up, not that the hour made them good.

import { z } from "zod";

export const postingTimesSchema = z.object({
  refreshedAt: z.string(),
  checked: z.number().int().nonnegative(),
  /** The search words used, shown on the Settings card. */
  words: z.array(z.string()).default([]),
  blocks: z.array(z.object({ hour: z.number().int().min(0).max(22), count: z.number().int().positive(), median: z.number().nonnegative() })),
});

export interface TimeBlock { /** Block start, IST: 0, 2 … 22. */ hour: number; count: number; /** Median views per subscriber, 1 decimal. */ median: number }
export interface PostingTimes { refreshedAt: string; checked: number; words: string[]; blocks: TimeBlock[] }

const IST_MS = 5.5 * 3600_000;
const DAY_MS = 86_400_000;
const MIN_IN_BLOCK = 5;
/** Videos younger than 3 days are still collecting views. */
const AGE_DAYS = { min: 3, max: 90 } as const;
const SUBS = { min: 50, max: 100_000 } as const;
/** YouTube needs a scheduled time at least 60 minutes ahead; the extra is for the clicks in between. */
const LEAD_MS = 75 * 60_000;

/** One channel counts this often in one block, so a channel with a fixed hour cannot decide it alone. */
const PER_CHANNEL = 3;

type Seen = { channelId?: string; watched?: boolean; videoId: string; publishedAt: Date | null; views: number; durationS: number; subs: number | null };

export function rankBlocks(videos: readonly Seen[], now: Date): { checked: number; blocks: TimeBlock[] } {
  const byBlock = new Map<number, number[]>();
  const seen = new Set<string>();
  const used = new Map<string, number>();
  for (const v of videos) {
    if (seen.has(v.videoId) || !v.publishedAt || v.subs === null || v.subs <= 0 || (!v.watched && (v.subs < SUBS.min || v.subs > SUBS.max)) || v.durationS <= 0 || v.durationS > 180) continue;
    const age = (now.getTime() - v.publishedAt.getTime()) / DAY_MS;
    if (age < AGE_DAYS.min || age > AGE_DAYS.max) continue;
    seen.add(v.videoId);
    const hour = Math.floor(new Date(v.publishedAt.getTime() + IST_MS).getUTCHours() / 2) * 2;
    if (v.channelId) {
      const key = `${hour} ${v.channelId}`;
      const n = used.get(key) ?? 0;
      if (n >= PER_CHANNEL) continue;
      used.set(key, n + 1);
    }
    byBlock.set(hour, [...(byBlock.get(hour) ?? []), v.views / v.subs]);
  }
  const blocks: TimeBlock[] = [];
  for (const [hour, values] of byBlock) {
    if (values.length < MIN_IN_BLOCK) continue;
    const s = values.sort((a, b) => a - b);
    const median = (s[Math.floor((s.length - 1) / 2)]! + s[Math.ceil((s.length - 1) / 2)]!) / 2;
    blocks.push({ hour, count: s.length, median: Math.round(median * 10) / 10 });
  }
  return { checked: seen.size, blocks: blocks.sort((a, b) => b.median - a.median || b.count - a.count) };
}

const squash = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Up to 3 search phrases from the most used title words and tags (best first). A channel's own name would only find that channel again. */
export function nicheWords(keywords: readonly string[], channelNames: readonly string[]): string[] {
  const names = channelNames.map(squash).filter(Boolean);
  const kept = keywords.filter((k) => !names.some((n) => squash(k).includes(n)));
  const phrases = kept.filter((k) => k.includes(" "));
  if (phrases.length) return phrases.slice(0, 3);
  const out: string[] = [];
  for (let i = 0; i < Math.min(6, kept.length); i += 2) out.push(kept.slice(i, i + 2).join(" "));
  return out;
}

/** The middle of the block as a datetime-local value in IST: today when far enough ahead, else tomorrow. */
export function nextSlot(hour: number, now: Date): string {
  const ist = now.getTime() + IST_MS; // read with getUTC*, this is India's wall clock
  let at = new Date(ist).setUTCHours(hour + 1, 0, 0, 0);
  while (at - ist < LEAD_MS) at += DAY_MS;
  return new Date(at).toISOString().slice(0, 16);
}

export function slotLabel(b: TimeBlock, borrowed: boolean): string {
  const h = b.hour + 1;
  return `${h % 12 || 12}:00 ${h < 12 ? "am" : "pm"} IST · ${b.count} similar Shorts, ${b.median} views per subscriber${borrowed ? " · borrowed from YouTube Shorts" : ""}`;
}
