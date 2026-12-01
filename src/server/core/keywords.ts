import type { Lang } from "./lang";

// Real search phrases for the SEO step: what people type into YouTube's search box, from its suggest endpoint (free, no
// key, unofficial: it can change or limit us, so every caller falls back to "no data"). Pure: no IO.

export const KEYWORDS_KEPT = 12;
const PER_QUERY_MAX = 10;
const LEADING = new Set(["how", "why", "what", "when", "who", "does", "do", "is", "are", "a", "an", "the", "to", "of"]);
const words = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{M}\p{N}\u200c\u200d]+/u).filter(Boolean);

/** Up to 4 short prompts for the suggest box, from the topic's core words: "how a microwave heats food" gives "microwave heats food" and "microwave heats", each plain and with a trailing space. */
export function seedQueries(topic: string): string[] {
  const core = words(topic).filter((w) => !LEADING.has(w));
  if (core.length === 0) return [];
  const bases = [...new Set([core.slice(0, 3).join(" "), core.slice(0, 2).join(" ")])].filter((b) => [...b].length >= 3);
  return bases.flatMap((b) => [b, `${b} `]).slice(0, 4);
}

export const autocompleteUrl = (q: string, lang: Lang): string =>
  `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=${lang}&ie=utf-8&oe=utf-8&q=${encodeURIComponent(q)}`;

/** The suggestions in a reply of the shape ["query", ["phrase", ...]]; anything else gives []. Text is cleaned: it is untrusted. */
export function parseAutocomplete(body: string): string[] {
  let json: unknown;
  try { json = JSON.parse(body); } catch { return []; }
  const list = Array.isArray(json) ? json[1] : null;
  if (!Array.isArray(list)) return [];
  return list
    .filter((x): x is string => typeof x === "string")
    .map((x) => x.replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim())
    .filter((x) => [...x].length >= 3 && [...x].length <= 80)
    .slice(0, PER_QUERY_MAX);
}

/** One list: a phrase that came back for more than one prompt first, then the order they arrived in. */
export function candidateKeywords(lists: readonly (readonly string[])[], max = KEYWORDS_KEPT): string[] {
  const seen = new Map<string, { text: string; n: number }>();
  for (const l of lists) for (const p of l) {
    const k = p.toLowerCase();
    const e = seen.get(k);
    if (e) e.n++;
    else seen.set(k, { text: p, n: 1 });
  }
  return [...seen.values()].sort((a, b) => b.n - a.n).slice(0, max).map((e) => e.text);
}
