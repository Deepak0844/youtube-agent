import type { Claim } from "@/server/core/script-contract";
import type { FilmLine } from "./voice";

// A film's plan in the studio's own shapes: the script the owner approves (with the treatment and facts beside it), its
// beats, and the claims of the facts screen. Pure: no IO.

const MAX_CLAIMS = 40;
const LABELS = ["sourced", "calculated", "typical"] as const;
const LINK = /https?:\/\/[^\s,;|<>"')\]]+/g;

export interface FactRow {
  claim: string;
  label: "sourced" | "calculated" | "typical";
  /** Only http and https addresses: these may be shown as links. */
  links: string[];
  /** The links column as written, when it holds no address: shown as plain text. */
  linkText: string;
  note: string;
}

/** The rows of FACTS.md, "- claim | label | links | note". A line that cannot be used is returned, never dropped. */
export function factRows(facts: string): { rows: FactRow[]; skipped: string[] } {
  const rows: FactRow[] = [];
  const skipped: string[] = [];
  for (const raw of facts.split("\n")) {
    const line = raw.trim();
    if (/^(\*\*|#+ *)?gaps\b/i.test(line)) break; // what could not be confirmed: not facts
    if (!line.startsWith("- ")) continue;
    const parts = line.slice(2).split("|").map((p) => p.trim());
    const [claim = "", label = "", links = "", ...rest] = parts;
    const kind = LABELS.find((l) => l === label.toLowerCase());
    if (parts.length < 3 || !claim || !kind || rows.length >= MAX_CLAIMS) {
      skipped.push(line);
      continue;
    }
    const found: string[] = links.match(LINK) ?? [];
    rows.push({ claim, label: kind, links: found, linkText: found.length ? "" : links, note: rest.join(" | ") });
  }
  return { rows, skipped };
}

/**
 * The claims of the facts screen, from the same rows. The film's research has no exact words from a page, so a sourced
 * claim's "quote" says it is the film's own note.
 */
export function factClaims(facts: string): { claims: Claim[]; skipped: string[] } {
  const { rows, skipped } = factRows(facts);
  const claims = rows.map(({ claim: text, label, links, note }): Claim => {
    if (label === "sourced") return links[0] ? { text, kind: "sourced", source_url: links[0], quote: `Film's note (not copied from the page): ${note || "no note"}` } : { text, kind: "computed", method: "No link given." };
    if (label === "calculated") return { text, kind: "computed", method: note || "No sum given." };
    return { text, kind: "computed", method: `Typical figure; sources may differ.${links.length ? ` Links: ${links.join(", ")}.` : ""}${note ? ` ${note}` : ""}` };
  });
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
