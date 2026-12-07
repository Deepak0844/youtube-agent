import { z } from "zod";
import type { FilmLine } from "./voice";

// The riddle shape: a question, a moment to guess, the answer, then an ask. The AI writes film/RIDDLE.json beside lines.json
// so the check reads fields and does not depend on the narration's language.

const id = z.string().trim().min(1).max(31);
export const riddleSchema = z.object({ question: id, reveal: id, ask: id, answer: z.string().trim().min(1).max(200), forChildren: z.boolean() }).strict();
export type Riddle = z.infer<typeof riddleSchema>;

export const RIDDLE_RULES = `This film is a RIDDLE. The first line asks the question. Then one or two lines let the viewer think, with a clue and never the answer. Then the answer line, then one short line on why it is so, and last an ask: viewers comment their guess. If the owner's notes say the viewers are children, the ask is to say the answer out loud instead, and no line mentions comments (YouTube turns them off on children's videos). The answer must be true: check it with your searches.
Also write film/RIDDLE.json beside lines.json: {"question":"<id of the first line>","reveal":"<id of the answer line>","ask":"<id of the last line>","answer":"<the answer in the words the narration uses>","forChildren":<true or false>}.`;

/** Said in the brief, which every drawing step reads. */
export const RIDDLE_BRIEF = "Riddle: never show or write the answer before its line is spoken. Leave about 2 seconds of quiet before the answer line (give it a later start), with the question still on screen.";

export function parseRiddle(raw: string): { ok: true; value: Riddle } | { ok: false; problem: string } {
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return { ok: false, problem: "film/RIDDLE.json is not valid JSON." }; }
  const r = riddleSchema.safeParse(json);
  return r.success ? { ok: true, value: r.data } : { ok: false, problem: `film/RIDDLE.json is not {question, reveal, ask, answer, forChildren}: ${r.error.issues[0]?.message ?? "bad shape"}.` };
}

/** Empty list = the riddle passes. */
export function riddleProblems(i: { riddle: Riddle; lines: readonly FilmLine[] }): string[] {
  const { riddle, lines } = i;
  const out: string[] = [];
  const reveal = lines.findIndex((l) => l.id === riddle.reveal);
  if (riddle.question !== lines[0]?.id) out.push("The question must be the first line.");
  if (riddle.ask !== lines.at(-1)?.id) out.push("The ask must be the last line.");
  if (reveal < 1) out.push("The reveal must be a line after the question.");
  const answer = riddle.answer.toLowerCase();
  const early = lines.slice(0, Math.max(0, reveal)).find((l) => `${l.text} ${l.say ?? ""}`.toLowerCase().includes(answer));
  if (early) out.push(`Line ${early.id} gives the answer before the reveal.`);
  if (riddle.forChildren && lines.some((l) => /comment|கமெண்ட்/i.test(l.text))) out.push("For children, ask them to say the answer out loud; no line may mention comments.");
  return out;
}
