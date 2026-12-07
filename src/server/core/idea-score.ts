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
  const views = mine.map((v) => v.views).sort((a, b) => a - b);
  const median = views.length ? (views[(views.length - 1) >> 1]! + views[views.length >> 1]!) / 2 : 0;
  const ratio = Math.max(0, ...mine.map((v) => Math.max(v.subs ? v.views / v.subs : 0, v.xMedian ?? 0)));
  const phrases = new Set(cited.map((e) => e.phrase));
  const crowded = videos(all).filter((v) => phrases.has(v.phrase) && v.views >= BIG_VIEWS && v.ageDays <= RECENT_DAYS).length;
  return {
    demand: median > 0 ? clamp(((Math.log10(median) - 3) / 3) * 100) : 0, // 1K views = 0, 1M = 100
    breakout: ratio > 0 ? clamp((Math.log10(ratio) / Math.log10(20)) * 100) : 0, // 20x = 100
    room: clamp(100 - 20 * crowded),
    fit: clamp(fit),
  };
}

export const totalScore = (p: ScoreParts): number =>
  clamp(p.demand * SCORE_WEIGHTS.demand + p.breakout * SCORE_WEIGHTS.breakout + p.room * SCORE_WEIGHTS.room + p.fit * SCORE_WEIGHTS.fit);
