import type { FilmLine } from "./voice";

// A film made again in another language keeps its drawing, which is keyed to the ids of the voice lines and of the labels.
// What the AI writes in the other language is accepted only when it keeps every one of them.

const LABEL_MAX = 200;

/** film/labels.json: an object of label id to the words in the new language. Null when it is anything else. */
export function parseLabels(text: string): Record<string, string> | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const [id, words] of Object.entries(raw)) {
    if (typeof words !== "string" || words.length > LABEL_MAX) return null;
    out[id] = words;
  }
  return out;
}

/** What is wrong with the translated lines and labels, in words the AI can act on. Nothing wrong: an empty list. */
export function translationProblems(source: readonly FilmLine[], out: readonly FilmLine[], sourceLabels: Record<string, string>, outLabels: Record<string, string>): string[] {
  const problems: string[] = [];
  const want = source.map((l) => l.id);
  if (out.length !== want.length || out.some((l, i) => l.id !== want[i])) problems.push(`The lines must be exactly ${want.join(", ")} in this order; you wrote ${out.map((l) => l.id).join(", ")}.`);
  const ids = Object.keys(sourceLabels).sort();
  const missing = ids.filter((id) => !(id in outLabels));
  const added = Object.keys(outLabels).filter((id) => !(id in sourceLabels)).sort();
  if (missing.length) problems.push(`film/labels.json must have exactly these labels: ${ids.join(", ")}; it is missing ${missing.join(", ")}.`);
  if (added.length) problems.push(`film/labels.json must have exactly these labels: ${ids.join(", ")}; it has ${added.join(", ")} that the film does not have.`);
  for (const id of ids) if (id in outLabels && !outLabels[id]!.trim()) problems.push(`The label ${id} is empty.`);
  return problems;
}

/** The labels as a part of the plan text the owner approves, so that approving the plan approves them too. */
export function labelsSection(labels: Record<string, string>): string {
  const rows = Object.keys(labels).sort().map((id) => `- ${id}: ${labels[id]}`);
  return `## On-screen labels (translated)\n${rows.length ? rows.join("\n") : "(none)"}`;
}
