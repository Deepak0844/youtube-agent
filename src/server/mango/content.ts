import type { Claim } from "@/server/core/script-contract";
import type { FilmLine } from "./voice";

// A film's plan in the studio's own shapes: the script the owner approves (with the treatment and facts beside it), its
// beats, and the claims of the facts screen. Pure: no IO.

const MAX_CLAIMS = 40;
const LABELS = ["sourced", "calculated", "typical"];
const LINK = /https?:\/\/[^\s,;|<>"')\]]+/g;

/**
 * Claims from FACTS.md lines "- claim | label | links | note". The film's research has no exact words from a page, so a
 * sourced claim's "quote" says it is the film's own note. A line that cannot be used is returned, never dropped.
 */
export function factClaims(facts: string): { claims: Claim[]; skipped: string[] } {
  const claims: Claim[] = [];
  const skipped: string[] = [];
  for (const raw of facts.split("\n")) {
    const line = raw.trim();
    if (/^(\*\*|#+ *)?gaps\b/i.test(line)) break; // what could not be confirmed: not facts
    if (!line.startsWith("- ")) continue;
    const parts = line.slice(2).split("|").map((p) => p.trim());
    const [text = "", label = "", links = "", ...rest] = parts;
    const kind = label.toLowerCase();
    if (parts.length < 3 || !text || !LABELS.includes(kind) || claims.length >= MAX_CLAIMS) {
      skipped.push(line);
      continue;
    }
    const note = rest.join(" | ");
    const found = links.match(LINK) ?? [];
    if (kind === "sourced") claims.push(found[0] ? { text, kind: "sourced", source_url: found[0], quote: `Film's note (not copied from the page): ${note || "no note"}` } : { text, kind: "computed", method: "No link given." });
    else if (kind === "calculated") claims.push({ text, kind: "computed", method: note || "No sum given." });
    else claims.push({ text, kind: "computed", method: `Typical figure; sources may differ.${found.length ? ` Links: ${found.join(", ")}.` : ""}${note ? ` ${note}` : ""}` });
  }
  return { claims, skipped };
}

/** The database takes no NUL character. */
const plain = (s: string) => s.replaceAll("\u0000", "");

/** The script content of a film. `revision` is the send-back it answers, so a new plan never has an old plan's hash. */
export function filmScript(topic: string, lines: FilmLine[], treatment: string, facts: string, revision: string | null) {
  const clean = lines.map((l) => ({ ...l, text: plain(l.text), ...(l.say !== undefined && { say: plain(l.say) }), ...(l.asr !== undefined && { asr: plain(l.asr) }) }));
  const { claims, skipped } = factClaims(plain(facts));
  return {
    title: [...plain(topic)].slice(0, 100).join(""),
    narration: clean.map((l) => l.text).join(" "),
    beats: clean.map((l) => ({ id: l.id, text: l.text })),
    evidence: claims,
    lines: clean,
    treatment: plain(treatment),
    facts: plain(facts),
    skippedFacts: skipped,
    revision,
  };
}
