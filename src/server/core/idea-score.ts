// An idea's score, from the evidence it cites. Pure: no IO. Only `fit` is the model's opinion; the rest is counted.
// The weights and curves are a first guess, to be tuned once published films have view data.

export type Evidence =
  | { n: number; kind: "video"; phrase: string; url: string; title: string; views: number; subs: number | null; xMedian: number | null; ageDays: number }
  | { n: number; kind: "web"; phrase: string; url: string; title: string; snippet: string; ageDays: number | null };
type VideoEvidence = Extract<Evidence, { kind: "video" }>;

export interface ScoreParts { demand: number; breakout: number; room: number; fit: number }
export const SCORE_WEIGHTS = { demand: 0.35, breakout: 0.3, room: 0.2, fit: 0.15 } as const;
const BIG_VIEWS = 100_000;
const RECENT_DAYS = 30;

const clamp = (n: number): number => (Number.isFinite(n) ? Math.round(Math.min(100, Math.max(0, n))) : 0);
const videos = (list: readonly Evidence[]): VideoEvidence[] => list.filter((e): e is VideoEvidence => e.kind === "video");

export function scoreParts(cited: readonly Evidence[], all: readonly Evidence[], fit: number): ScoreParts {
  const mine = videos(cited);
  // Views a day, so an old hit does not outweigh what people watch now.
  const rates = mine.map((v) => v.views / Math.max(1, v.ageDays)).sort((a, b) => a - b);
  const median = rates.length ? (rates[(rates.length - 1) >> 1]! + rates[rates.length >> 1]!) / 2 : 0;
  const bySize = Math.max(0, ...mine.map((v) => (v.subs ? v.views / v.subs : 0)));
  const byUsual = Math.max(0, ...mine.map((v) => v.xMedian ?? 0));
  const breakout = Math.max(bySize > 0 ? Math.log10(bySize) / 2 : 0, byUsual > 0 ? Math.log10(byUsual) / Math.log10(20) : 0);
  // One hit can be luck: it takes three cited videos to earn the full audience and breakout marks.
  const trust = [0, 0.7, 0.85][mine.length] ?? 1;
  const phrases = new Set(cited.map((e) => e.phrase));
  const crowded = videos(all).filter((v) => phrases.has(v.phrase) && v.views >= BIG_VIEWS && v.ageDays <= RECENT_DAYS).length;
  return {
    demand: median > 0 ? clamp(clamp(((Math.log10(median) - 2) / 3) * 100) * trust) : 0, // 100 views a day = 0, 100K = 100
    breakout: clamp(clamp(breakout * 100) * trust), // 100x the channel's size, or 20x its usual
    room: clamp(100 - 20 * crowded),
    fit: clamp(fit),
  };
}

export const totalScore = (p: ScoreParts): number =>
  clamp(p.demand * SCORE_WEIGHTS.demand + p.breakout * SCORE_WEIGHTS.breakout + p.room * SCORE_WEIGHTS.room + p.fit * SCORE_WEIGHTS.fit);
