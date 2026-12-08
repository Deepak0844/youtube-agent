import { estimateTimings, mapToScript } from "../core/alignment";

// The short captions of a 3D film: one to three of the script's own words in time with the voice. The app makes them, so
// the AI spends nothing on them and no spelling comes from the voice check. Pure: no IO (the render helper uses it too).

export interface WordCaption { id: string; text: string; t0: number; t1: number }

const HOLD_S = 0.4;
const STEP_S = 0.05;
const ENDS = /[.,?!:;]["'”’)\]]*$/;
const letters = new Intl.Segmenter("ta", { granularity: "grapheme" });
const fits = (s: string) => (/\p{Script=Tamil}/u.test(s) ? [...letters.segment(s)].length <= 14 : s.length <= 16);

export function wordCaptions(a: {
  lines: Array<{ id: string; text: string }>;
  /** The second each line starts in the film. */
  starts: Record<string, number>;
  /** What the voice check heard, per line, counted from the line's start. */
  words: Record<string, Array<{ word: string; startS: number; endS: number }>>;
  durations: Record<string, number>;
  /** Most words in one caption. */
  most?: 1 | 3;
}): WordCaption[] {
  const groups: Array<{ text: string; startS: number; endS: number }> = [];
  for (const { id, text } of a.lines) {
    if (!Object.hasOwn(a.starts, id)) continue;
    const at = a.starts[id]!;
    const script = text.split(/\s+/).filter((w) => /[^\p{P}]/u.test(w)); // a lone dash is not a word
    const seconds = a.durations[id] ?? 0;
    const heard = (a.words[id] ?? []).filter((w) => w.word).map((w) => ({ ...w, p: 1 }));
    const mapped = mapToScript(script, heard, seconds).words;
    let group: string[] = [];
    let from = 0;
    let to = 0;
    const close = () => {
      if (group.length) groups.push({ text: group.join(" "), startS: at + from, endS: at + to });
      group = [];
    };
    for (const w of mapped.length ? mapped : estimateTimings(script, seconds)) {
      if (group.length && !fits([...group, w.word].join(" "))) close();
      if (!group.length) from = w.startS;
      group.push(w.word);
      to = w.endS;
      if (group.length === (a.most ?? 3) || ENDS.test(w.word)) close();
    }
    close();
  }
  groups.sort((x, y) => x.startS - y.startS);
  let last = -STEP_S;
  const t0 = groups.map((g) => (last = Math.max(g.startS, last + STEP_S)));
  const round = (s: number) => Math.round(s * 1000) / 1000;
  return groups.map((g, i) => ({
    id: `w-${String(i + 1).padStart(4, "0")}`,
    text: g.text,
    t0: round(t0[i]!),
    t1: round(Math.min(t0[i + 1] ?? Infinity, Math.max(g.endS, t0[i]!) + HOLD_S)),
  }));
}
