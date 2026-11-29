// Spoken-time estimate of script beats. Pure: no IO.

export const WORDS_PER_SEC = 2.7;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Estimated start/end second of each beat from its words at 2.7 words/sec; a beat's end has slack up to the next beat's start. */
export function estimateBeatTimes(texts: readonly string[]): Array<{ est_start: number; est_end: number }> {
  let at = 0;
  const starts = texts.map((t) => {
    const s = at;
    at += t.split(/\s+/).filter(Boolean).length / WORDS_PER_SEC;
    return s;
  });
  return starts.map((s, i) => ({ est_start: r1(s), est_end: r1(i + 1 < starts.length ? starts[i + 1]! : at) }));
}

/** Beats with est_start/est_end added when every beat carries text; other fields untouched. */
export function withTimeEstimates<T extends object>(beats: readonly T[]): T[] {
  const text = (b: T): unknown => (b as { text?: unknown }).text;
  if (beats.length === 0 || !beats.every((b) => typeof text(b) === "string")) return [...beats];
  const t = estimateBeatTimes(beats.map((b) => text(b) as string));
  return beats.map((b, i) => ({ ...b, ...t[i]! }));
}
