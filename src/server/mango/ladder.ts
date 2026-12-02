import { z } from "zod";
import type { FilmHook } from "./prompts";
import type { FilmLine } from "./voice";

// The ladder shape's structure check. The AI writes film/TURNS.json beside lines.json, so the check reads fields and
// does not depend on English words (Tamil films pass the same way).

const text = z.string().trim().min(1).max(300);
export const turnsSchema = z.object({ turns: z.array(z.object({ line: text, problem: text, fix: text }).strict()).min(1).max(12), payoff: text }).strict();
export type Turns = z.infer<typeof turnsSchema>;

export const MIN_TURNS = 4;
/** A quick-hook film (12 to 18 seconds) holds only two turns. */
export const SHORT_MAX_S = 18;
export const SHORT_TURNS = 2;
export const minTurnsFor = (maxSeconds: number): number => (maxSeconds <= SHORT_MAX_S ? SHORT_TURNS : MIN_TURNS);
/** English call-to-action phrases only, checked line by line: Tamil lines are covered by the structured turns. */
const CTA = [/\bsubscribe\b/i, /\bcomment below\b/i, /\bfollow (me |us )?for (more|part|updates)\b/i, /\blike (and|&) (subscribe|share|follow)\b/i, /\bhit the bell\b/i, /\bsmash the like\b/i];
/** Case, quotes, punctuation and spacing do not count as a different opening line. */
const fold = (s: string): string => s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/** The first narration line that asks the viewer to subscribe, comment or follow, or undefined. */
export const callToAction = (lines: readonly FilmLine[]): string | undefined => lines.find((l) => CTA.some((re) => re.test(l.text)))?.text;

export function parseTurns(raw: string): { ok: true; value: Turns } | { ok: false; problem: string } {
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return { ok: false, problem: "film/TURNS.json is not valid JSON." }; }
  const r = turnsSchema.safeParse(json);
  return r.success ? { ok: true, value: r.data } : { ok: false, problem: `film/TURNS.json is not {turns:[{line,problem,fix}], payoff}: ${r.error.issues[0]?.message ?? "bad shape"}.` };
}

/** Empty list = the ladder passes. */
export function ladderProblems(i: { turns: Turns; lines: readonly FilmLine[]; hook?: FilmHook; minTurns?: number }): string[] {
  const out: string[] = [];
  const min = i.minTurns ?? MIN_TURNS;
  if (i.turns.turns.length < min) out.push(`The ladder has ${i.turns.turns.length} turns: it needs at least ${min} turns, each a problem and its fix.`);
  // Each turn must point at its own later narration line, in order: a turns file cannot claim turns nobody hears.
  const at = i.turns.turns.map((t) => i.lines.findIndex((l) => l.id === t.line));
  if (at.some((n, k) => n <= (k ? at[k - 1]! : 0))) out.push(`In film/TURNS.json each turn's "line" must be the id of its own line in lines.json, after the first line and in narration order.`);
  // Joined, because a two-sentence hook may be split over two short lines.
  const opening = i.lines.map((l) => l.text).join(" ");
  if (i.hook && !fold(opening).startsWith(fold(i.hook.text))) out.push(`The first narration line must be the chosen hook: "${i.hook.text}".`);
  const cta = callToAction(i.lines);
  if (cta) out.push(`The narration has a call to action ("${cta}"): end on the payoff.`);
  return out;
}
