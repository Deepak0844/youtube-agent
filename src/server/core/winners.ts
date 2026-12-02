import { cleanText, type VideoInfo } from "./research";

// "Find winners": Shorts that got far more views than their channel's size would suggest, found by searching a topic. Pure: no IO.
// Everything YouTube returns is untrusted data: ids are format-checked, numbers coerced, text cleaned. Nothing found is stored.

export const WINNER_DEFAULTS = { subsMax: 50_000, subsMin: 50, maxAgeDays: 90, maxDurationS: 180, shown: 25 } as const;
/** The subscriber ceilings the form offers. */
export const SUBS_CEILINGS = [10_000, 50_000, 100_000] as const;
/** relevanceLanguage values for the app's narration languages. */
export const WINNER_LANGS = ["en", "ta", "hi", "te", "ml", "kn"] as const;
export const KEYWORD_MIN = 3;
export const KEYWORD_MAX = 80;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const DAY_MS = 86_400_000;

/** The search phrase, cleaned, or null when it is too short or too long to search. */
export function winnerKeyword(raw: unknown): string | null {
  const k = cleanText(raw, KEYWORD_MAX + 1);
  return k.length >= KEYWORD_MIN && k.length <= KEYWORD_MAX ? k : null;
}

/** The search.list query: recent Shorts-length videos on the topic, most viewed first. One call. */
export function winnerSearchParams(keyword: string, lang: string, now: Date): Record<string, string> {
  return {
    part: "snippet", type: "video", videoDuration: "short", order: "viewCount", maxResults: "50", q: keyword,
    publishedAfter: new Date(now.getTime() - WINNER_DEFAULTS.maxAgeDays * DAY_MS).toISOString(),
    ...((WINNER_LANGS as readonly string[]).includes(lang) ? { relevanceLanguage: lang } : {}),
  };
}

export function parseSearchVideoIds(body: unknown): string[] {
  const list = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const it of list as Array<{ id?: { videoId?: unknown } }>) {
    const id = it?.id?.videoId;
    if (typeof id === "string" && ID.test(id)) out.push(id);
  }
  return [...new Set(out)];
}

export interface ChannelSubs { id: string; title: string; /** null when the channel hides its subscriber count */ subs: number | null }
export function parseChannelSubs(body: unknown): ChannelSubs[] {
  const list = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(list)) return [];
  const out: ChannelSubs[] = [];
  for (const it of list as Array<{ id?: unknown; snippet?: Record<string, unknown>; statistics?: Record<string, unknown> }>) {
    if (typeof it?.id !== "string" || !ID.test(it.id)) continue;
    const st = it.statistics ?? {};
    const n = typeof st.subscriberCount === "string" || typeof st.subscriberCount === "number" ? Number(st.subscriberCount) : NaN;
    out.push({ id: it.id, title: cleanText(it.snippet?.title, 120), subs: st.hiddenSubscriberCount === true || !Number.isFinite(n) || n < 0 ? null : Math.floor(n) });
  }
  return out;
}

export interface Winner { videoId: string; title: string; channelId: string; channelTitle: string; subs: number; views: number; ratio: number; durationS: number; ageDays: number }

/** Videos of Shorts length, recent, from channels with a known size inside the ceiling, best views per subscriber first. */
export function rankWinners(videos: readonly VideoInfo[], channels: readonly ChannelSubs[], now: Date, o: { subsMax?: number; subsMin?: number } = {}): Winner[] {
  const subsMax = o.subsMax ?? WINNER_DEFAULTS.subsMax;
  const subsMin = o.subsMin ?? WINNER_DEFAULTS.subsMin;
  const by = new Map(channels.map((c) => [c.id, c]));
  const out: Winner[] = [];
  for (const v of videos) {
    const c = by.get(v.channelId);
    if (!c || c.subs === null || c.subs < subsMin || c.subs > subsMax) continue;
    if (v.durationS <= 0 || v.durationS > WINNER_DEFAULTS.maxDurationS || !v.publishedAt) continue;
    const ageDays = Math.floor((now.getTime() - v.publishedAt.getTime()) / DAY_MS);
    if (ageDays < 0 || ageDays > WINNER_DEFAULTS.maxAgeDays) continue;
    out.push({ videoId: v.videoId, title: v.title, channelId: c.id, channelTitle: c.title, subs: c.subs, views: v.views, ratio: Math.round((v.views / c.subs) * 10) / 10, durationS: v.durationS, ageDays });
  }
  return out.sort((a, b) => b.ratio - a.ratio).slice(0, WINNER_DEFAULTS.shown);
}
