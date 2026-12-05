// The Reel cover's pictures: moments of a Mango world film drawn again without captions, so the owner can pick a clean one. Pure: no IO.

const MAX = 12;
const GAP_S = 3;
const EVEN = 6;
const FILE = /^t_(\d+(?:\.\d+)?)\.jpg$/;

const round = (t: number) => Math.round(t * 100) / 100;

/** The moments to draw: the middle of each spoken line (a line ends where the next starts, the last at `dur`), none within 3 s of
 *  the one kept before it, at most 12. Fewer than 3 lines: 6 moments spread over the film. */
export function coverTimes(dur: number, lineStarts: number[]): number[] {
  const starts = lineStarts.filter((s) => Number.isFinite(s) && s >= 0 && s < dur).sort((a, b) => a - b);
  if (starts.length < 3) return Array.from({ length: EVEN }, (_, k) => round(((k + 0.5) / EVEN) * dur));
  const kept: number[] = [];
  starts.forEach((s, i) => {
    const mid = (s + (starts[i + 1] ?? dur)) / 2;
    if (kept.length === 0 || mid - kept[kept.length - 1]! >= GAP_S) kept.push(mid);
  });
  const picked = kept.length <= MAX ? kept : Array.from({ length: MAX }, (_, i) => kept[Math.floor((i * kept.length) / MAX)]!);
  return picked.map(round);
}

/** The cover pictures among a folder's file names, in time order. Anything else is left out. */
export function coverStillFiles(names: string[]): string[] {
  return names
    .flatMap((n) => {
      const m = FILE.exec(n);
      return m ? [{ n, t: Number(m[1]) }] : [];
    })
    .sort((a, b) => a.t - b.t)
    .map((x) => x.n);
}
