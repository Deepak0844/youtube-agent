import { lev } from "./alignment";

// Is a voiced line what was meant to be said, at a volume the viewer can hear? Pure: no IO. Speech-to-text mishears names and
// small words, so one wrong word in the middle of a line passes (known gap); the ends of a line, runs of words and "not" do not.

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const small = (n: number): string[] => (n < 20 ? [ONES[n]!] : [TENS[Math.floor(n / 10)]!, ...(n % 10 ? [ONES[n % 10]!] : [])]);

/** 0-99 and years 1100-2099 as spoken words; any other number stays as digits. */
function spoken(digits: string): string[] {
  const n = Number(digits);
  if (n < 100) return small(n);
  if (n < 1100 || n > 2099) return [digits];
  if (n >= 2000 && n < 2010) return ["two", "thousand", ...(n % 100 ? small(n % 100) : [])];
  const tail = n % 100;
  return [...small(Math.floor(n / 100)), ...(tail === 0 ? ["hundred"] : tail < 10 ? ["oh", ...small(tail)] : small(tail))];
}

interface Word { w: string; no: boolean; num: boolean }

// A wrong number or the opposite word changes a fact, so for these "close spelling" never counts, anywhere in the line.
const NUMBER_WORDS = new Set([...ONES, ...TENS.slice(2), "hundred", "thousand", "million", "billion", "lakh", "crore"]);
const isNumber = (w: string): boolean => NUMBER_WORDS.has(w) || /^\d+s?$/.test(w);
const OPPOSITE_STARTS: Array<[string, string]> = [["", "un"], ["", "in"], ["", "im"], ["", "il"], ["", "ir"], ["", "dis"], ["", "non"], ["in", "de"], ["in", "ex"], ["im", "ex"]];
const opposite = (a: string, b: string): boolean =>
  OPPOSITE_STARTS.some(([x, y]) => [[a, b], [b, a]].some(([p, q]) => p!.startsWith(x) && q!.startsWith(y) && p!.length - x.length >= 4 && p!.slice(x.length) === q!.slice(y.length)));

function words(text: string): Word[] {
  // "1,000" is one number and "3.5" is "three point five": without this, 3.5 would read the same as 35.
  const plain = text.normalize("NFC").toLowerCase().replace(/(\d),(?=\d)/g, "$1").replace(/(\d)\.(?=\d)/g, "$1 point ");
  return plain.split(/[\s\p{Pd}]+/u).flatMap((raw) => {
    // British -tre reads the same as American -ter (centre/center); speech-to-text picks either.
    const w = raw.replace(/[^\p{L}\p{M}\p{N}]/gu, "").replace(/(\p{L}{2,})tre(s?)$/u, "$1ter$2");
    if (!w) return [];
    const no = w === "not" || w === "no" || w === "never" || w === "cannot" || /n['’]t\P{L}*$/u.test(raw);
    return /^\d+$/.test(w) ? spoken(w).map((x) => ({ w: x, no: false, num: true })) : [{ w, no, num: isNumber(w) }];
  });
}

const close = (a: string, b: string): boolean => a === b || (a.length >= 3 && b.length >= 3 && 1 - lev(a, b) / Math.max(a.length, b.length) >= 0.7);
const same = (a: Word, b: Word): boolean => a.no === b.no && (a.num || b.num ? a.w === b.w : !opposite(a.w, b.w) && close(a.w, b.w));
// Speech-to-text often drops or swaps a short joining word at the edge of a line ("But batteries..." heard as "The batteries..." or
// "Batteries..."). These carry no fact, so one of them alone differing is not a failure. "not", "no" and numbers are never here.
const FILLER = new Set("but and so then now yet or the a an well oh".split(" "));
const negations = (list: Word[]): number => list.filter((x) => x.no).length;
const numbers = (list: Word[]): string => list.filter((x) => x.num).map((x) => x.w).join(" ");

/** True when `heard` differs from `meant` in a way that fails the line. */
function differs(meant: Word[], heard: Word[]): boolean {
  const n = meant.length, m = heard.length;
  const d = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  const step = (i: number, j: number) => d[i - 1]![j - 1]! + (same(meant[i - 1]!, heard[j - 1]!) ? 0 : 1);
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i]![j] = Math.min(step(i, j), d[i - 1]![j]! + 1, d[i]![j - 1]! + 1);

  // Walk back, gathering each run of differences and judging it where it ends.
  let i = n, j = m, endI = n, endJ = m, bad = false;
  const judge = () => {
    const a = meant.slice(i, endI), b = heard.slice(j, endJ);
    if (!a.length && !b.length) return;
    if (negations(a) !== negations(b) || numbers(a) !== numbers(b) || a.some((x) => b.some((y) => opposite(x.w, y.w)))) bad = true;
    else if (a.length <= 1 && b.length <= 1 && [...a, ...b].every((x) => FILLER.has(x.w))) return;
    else if (!close(a.map((x) => x.w).join(""), b.map((x) => x.w).join("")) && (i === 0 || endI === n || a.length > 1 || b.length > 1)) bad = true;
  };
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && same(meant[i - 1]!, heard[j - 1]!) && d[i]![j] === step(i, j)) {
      judge();
      i--; j--;
      endI = i; endJ = j;
    } else if (i > 0 && j > 0 && d[i]![j] === step(i, j)) { i--; j--; }
    else if (i > 0 && d[i]![j] === d[i - 1]![j]! + 1) i--;
    else j--;
  }
  judge();
  return bad;
}

/** `expected` holds what was sent to be spoken and the line as shown; matching either passes. Null = good, else a short reason. */
export function wordProblem(expected: string[], heard: string): string | null {
  const got = words(heard);
  if (expected.some((text) => !differs(words(text), got))) return null;
  const clip = heard.length > 120 ? `${heard.slice(0, 120)}…` : heard;
  return got.length ? `wrong words, heard: "${clip}"` : "no words were heard";
}

/** `db` is the line's loudness (LUFS, or the mean level of a clip too short for that). The target is -16, give or take 4. */
export function loudnessProblem(db: number): string | null {
  if (!Number.isFinite(db)) return "the loudness could not be measured";
  return Math.abs(db + 16) <= 4 ? null : `${db < -16 ? "too quiet" : "too loud"} (${db.toFixed(1)}, should be about -16)`;
}
