import type pg from "pg";
import { MAX_EVIDENCE, MAX_PHRASES, typeRules } from "@/server/core/idea-research";
import { scoreParts, totalScore, type Evidence } from "@/server/core/idea-score";
import { cleanText } from "@/server/core/research";
import type { Keyring } from "@/server/core/vault-crypto";
import { searxSearch, type SearxResult } from "@/server/llm/searxng-client";
import { saveIdeaProof } from "./ideas";
import { searchShorts, type SearchShortsResult } from "./research";
import { quotaLeft, type GoogleHttp } from "./youtube-channels";

// Gathers the evidence idea research writes from: recent Shorts on each search phrase (YouTube) and web pages (the app's own
// SearXNG). Everything is untrusted text. A source that fails is named in `problems` and the run goes on with the rest.

/** Searching stops while this much YouTube quota is left, so research never takes what uploads need (about two). */
export const QUOTA_KEPT_FOR_UPLOADS = 3400;
const SEARCH_UNITS = 102; // search.list + videos.list + channels.list
const MAX_BREAKOUTS = 10;
const DAY_MS = 86_400_000;
const SHORT_S = 180;

export interface EvidenceDeps {
  youtube(phrase: string): Promise<SearchShortsResult>;
  web(phrase: string): Promise<SearxResult[]>;
  quotaLeft(): Promise<number>;
}

type NoNumber<E> = E extends unknown ? Omit<E, "n"> : never;

export async function collectEvidence(deps: EvidenceDeps, phrases: readonly string[], breakouts: readonly Evidence[], now: Date, type: string): Promise<{ evidence: Evidence[]; problems: string[] }> {
  const news = typeRules(type) === "news";
  const videos = new Map<string, NoNumber<Evidence> & { kind: "video" }>();
  const pages = new Map<string, NoNumber<Evidence> & { kind: "web" }>();
  const problems: string[] = [];
  const age = (at: Date): number => Math.max(0, Math.floor((now.getTime() - at.getTime()) / DAY_MS));
  let youtube = true;
  let web = true;
  for (const phrase of phrases.slice(0, MAX_PHRASES)) {
    if (youtube) {
      try {
        if ((await deps.quotaLeft()) < QUOTA_KEPT_FOR_UPLOADS + SEARCH_UNITS) throw new Error("the rest of today's quota is kept for uploads");
        const r = await deps.youtube(phrase);
        if (!r.ok) throw new Error(r.reason);
        for (const v of r.videos) {
          if (!v.publishedAt || v.durationS <= 0 || v.durationS > SHORT_S) continue;
          const url = `https://www.youtube.com/shorts/${v.videoId}`;
          videos.set(url, { kind: "video", phrase, url, title: v.title, views: v.views, subs: v.subs, xMedian: null, ageDays: age(v.publishedAt) });
        }
      } catch (e) {
        youtube = false;
        problems.push(`YouTube search stopped: ${e instanceof Error ? cleanText(e.message, 120) : "unknown"}`);
      }
    }
    if (web) {
      try {
        for (const r of await deps.web(phrase)) {
          if (!r.url.startsWith("https://") || pages.has(r.url)) continue;
          const at = r.publishedDate ? new Date(r.publishedDate) : null;
          // A news search asks for the last week only, so a result without a date counts as a week old.
          const ageDays = at && !Number.isNaN(at.getTime()) ? age(at) : news ? 7 : null;
          pages.set(r.url, { kind: "web", phrase, url: r.url, title: cleanText(r.title, 200), snippet: cleanText(r.content, 200), ageDays });
        }
      } catch {
        web = false;
        problems.push("web search is not available");
      }
    }
  }
  const first = breakouts.slice(0, MAX_BREAKOUTS);
  const own = new Set(first.map((b) => b.url));
  const space = MAX_EVIDENCE - first.length;
  const webSlots = Math.min(pages.size, news ? 20 : 10);
  const top = [...videos.values()].filter((v) => !own.has(v.url)).sort((a, b) => b.views - a.views).slice(0, space - webSlots);
  const rest = [...pages.values()].slice(0, space - top.length);
  const ordered: Array<NoNumber<Evidence>> = news ? [...rest, ...first, ...top] : [...first, ...top, ...rest];
  return { evidence: ordered.map((e, i) => ({ ...e, n: i + 1 }) as Evidence), problems };
}

/** Proof for an idea the owner typed: one search on its topic. No model call, so "fits this channel" sits in the middle. */
export async function proveIdea(db: pg.Pool, deps: EvidenceDeps, ideaId: string, topic: string, type: string, now: Date = new Date()): Promise<boolean> {
  const { evidence } = await collectEvidence({ ...deps, web: async () => [] }, [topic.slice(0, 80)], [], now, type);
  if (evidence.length === 0) return false;
  const cited = evidence.slice(0, 4);
  const parts = scoreParts(cited, evidence, 50);
  await saveIdeaProof(db, ideaId, { tag: "search", parts, proofScore: totalScore(parts), evidence: cited });
  return true;
}

/** The real sources for one channel. */
export function evidenceDeps(db: pg.Pool, ring: Keyring | (() => Keyring), http: GoogleHttp, ch: { id: string; language: string; type: string }, now: Date = new Date()): EvidenceDeps {
  const rules = typeRules(ch.type);
  return {
    youtube: (phrase) => searchShorts(db, ring, http, ch.id, phrase, ch.language.split("-")[0] || "en", rules === "kids", now),
    web: (phrase) => searxSearch(process.env.SEARXNG_URL ?? "", phrase, { ...(rules === "news" ? { categories: "news" as const, timeRange: "week" as const } : {}), safe: rules === "kids" }),
    quotaLeft: () => quotaLeft(db, now),
  };
}
