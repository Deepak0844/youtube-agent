import { speakingRate, type Lang } from "@/server/core/lang";
import hooks from "./hooks.json";

// Hook scorer, ported from hookscore.py in github.com/Jakeschincariol/youtube-agent-skill (MIT, (c) 2026 Jake Schincariol).
// Five properties 0 to 100; the verdict is 60% the mean and 40% the weakest one. The patterns are English: score the English
// version of a hook. Pure; any string gives a score, never an error.

const FILLER = new Set(["basically", "actually", "literally", "just", "really", "very", "so", "kind", "sort", "like", "guys", "hey", "welcome", "today", "video", "subscribe", "channel"]);
const VAGUE = new Set(["amazing", "incredible", "insane", "crazy", "huge", "massive", "game", "changer", "secret", "powerful", "ultimate", "best", "revolutionary", "mind", "blowing", "unbelievable"]);
const CONCRETE = /\b(\d[\d,.]*\s?(%|k|m|x|s|m|h)?|\$\d|\d+\s?(second|minute|hour|day|week|month|year)s?)\b/gi;
const YOU = /\b(you|your|you're|youre|yourself)\b/gi;
const STAKE = /\b(lose|lost|wasting|waste|quit|fail|broke|cost|risk|before|stop|never|die|dying|dead)\b/gi;
const CURIOSITY = /\b(why|how|what|which|until|before|but|nobody|almost|except|reason|actually)\b/gi;
const count = (re: RegExp, t: string): number => t.match(re)?.length ?? 0;
const words = (t: string): string[] => t.toLowerCase().match(/[a-z0-9'%$.]+/g) ?? [];
const clamp = (n: number): number => Math.max(0, Math.min(100, n));

export interface HookFormula { id: string; name: string; shape: string; example: string; fails_when: string; match: string[] }
export const FORMULAS: readonly HookFormula[] = hooks.hooks;

export type HookProp = "SPECIFICITY" | "ADDRESS" | "STAKES" | "CURIOSITY" | "BREVITY";
export interface HookScore { score: number; band: "STRONG" | "WORKABLE" | "WEAK"; formula: string; formulaId: string | null; weakest: HookProp; props: Record<HookProp, number> }

/** Where a hook counts as worth looking at. Set from the 6 explainer winners (42 to 56) against 5 weak openers (23 to 36). Only warns. */
export const HOOK_FLOOR = 40;

/** The longest spoken hook, in words: about 8 seconds at the language's speaking rate. The skill's 9 to 24 is the same band for English. */
export const hookMaxWords = (lang: Lang, seconds = 8): number => Math.round(speakingRate(lang) * seconds);

function specificity(t: string): number {
  const w = words(t);
  if (!w.length) return 0;
  let s = 34 + count(CONCRETE, t) * 22 - w.filter((x) => VAGUE.has(x)).length * 16 - w.filter((x) => FILLER.has(x)).length * 5;
  s += Math.min(18, 6 * t.split(/\s+/).slice(1).filter((x) => /^\p{Lu}/u.test(x)).length);
  return clamp(s);
}
function address(t: string): number {
  const first = YOU.test(t.split(/\s+/).slice(0, 6).join(" ")) ? 30 : 0;
  YOU.lastIndex = 0;
  return clamp(26 + count(YOU, t) * 20 + first);
}
const stakes = (t: string): number => clamp(22 + count(STAKE, t) * 26 + (count(CONCRETE, t) ? 14 : 0));
function curiosity(t: string): number {
  const closed = /\b(because|so that|which means)\b/i.test(t) ? -18 : 0;
  return clamp(24 + count(CURIOSITY, t) * 17 + (t.trim().endsWith("?") ? 18 : 0) + closed);
}
function brevity(t: string, hi: number, lo: number): number {
  const n = words(t).length;
  if (n === 0) return 0;
  if (n >= lo && n <= hi) return 100;
  return n < lo ? Math.max(30, 100 - (lo - n) * 11) : Math.max(10, 100 - (n - hi) * 7);
}

export function scoreHook(textEn: string, opts: { maxWords?: number } = {}): HookScore {
  const props: Record<HookProp, number> = { SPECIFICITY: specificity(textEn), ADDRESS: address(textEn), STAKES: stakes(textEn), CURIOSITY: curiosity(textEn), BREVITY: opts.maxWords ? brevity(textEn, opts.maxWords, Math.round(opts.maxWords * 0.4)) : brevity(textEn, 24, 9) };
  const vals = Object.values(props);
  const score = Math.round(0.6 * (vals.reduce((a, b) => a + b, 0) / vals.length) + 0.4 * Math.min(...vals));
  let best: HookFormula | null = null;
  let hits = 0;
  for (const f of FORMULAS) {
    const n = f.match.filter((p) => new RegExp(p, "i").test(textEn)).length;
    if (n > hits) { best = f; hits = n; }
  }
  const weakest = (Object.keys(props) as HookProp[]).reduce((a, b) => (props[b] < props[a] ? b : a));
  return { score, band: score >= 72 ? "STRONG" : score >= 55 ? "WORKABLE" : "WEAK", formula: best?.name ?? "Unclassified", formulaId: best?.id ?? null, weakest, props };
}

/** Best first. The sort is stable, so equal scores keep the order the model wrote them in. */
export function rankHooks<T extends { textEn: string }>(list: readonly T[], opts: { maxWords?: number } = {}): Array<T & { hookScore: HookScore }> {
  return list.map((h) => ({ ...h, hookScore: scoreHook(h.textEn, opts) })).sort((a, b) => b.hookScore.score - a.hookScore.score);
}
