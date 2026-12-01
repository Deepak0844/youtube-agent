import { z } from "zod";
import type { FilmHook } from "./prompts";
import type { FilmLine } from "./voice";

// The ladder shape's structure check. The AI writes film/TURNS.json beside lines.json, so the check reads fields and
// does not depend on English words (Tamil films pass the same way).

const text = z.string().trim().min(1).max(300);
export const turnsSchema = z.object({ turns: z.array(z.object({ problem: text, fix: text }).strict()).min(1).max(12), payoff: text }).strict();
export type Turns = z.infer<typeof turnsSchema>;

export const MIN_TURNS = 4;
/** English call-to-action phrases only: Tamil lines are covered by the structured turns. */
const CTA_WORDS = ["subscribe", "comment below", "follow for", "like and", "hit the bell", "smash the like"];
const norm = (s: string): string => s.normalize("NFC").trim().replace(/\s+/g, " ");

export function parseTurns(raw: string): { ok: true; value: Turns } | { ok: false; problem: string } {
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return { ok: false, problem: "film/TURNS.json is not valid JSON." }; }
  const r = turnsSchema.safeParse(json);
  return r.success ? { ok: true, value: r.data } : { ok: false, problem: `film/TURNS.json is not {turns:[{problem,fix}], payoff}: ${r.error.issues[0]?.message ?? "bad shape"}.` };
}

/** Empty list = the ladder passes. */
export function ladderProblems(i: { turns: Turns; lines: readonly FilmLine[]; hook?: FilmHook }): string[] {
  const out: string[] = [];
  if (i.turns.turns.length < MIN_TURNS) out.push(`The ladder has ${i.turns.turns.length} turns: it needs at least ${MIN_TURNS} turns, each a problem and its fix.`);
  const first = i.lines[0]?.text;
  if (i.hook && (first === undefined || norm(first) !== norm(i.hook.text))) out.push(`The first narration line must be the chosen hook: "${i.hook.text}".`);
  const spoken = i.lines.map((l) => l.text.toLowerCase()).join(" ");
  const cta = CTA_WORDS.find((w) => spoken.includes(w));
  if (cta) out.push(`The narration has a call to action ("${cta}"): end on the payoff.`);
  return out;
}
