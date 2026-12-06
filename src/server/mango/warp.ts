import { KnownFailure } from "@/server/core/paid-call";

// A film made again in another language keeps its pictures; its time moves to the new voice. This works out warp.json's
// anchors: pairs of [seconds in the new film, seconds in the main film]. The page (engine-kit/mango-world/kit/page.js) draws
// the main film's frame for each new second.

/** The smallest silence kept between two lines, so that no two lines ever start together. */
const MIN_GAP_S = 0.1;

export interface WarpInput {
  /** Where each line starts in the main film, and how long the main film's voice says it. */
  oldStarts: Record<string, number>;
  oldLengths: Record<string, number>;
  /** How long the new voice says each line. */
  newLengths: Record<string, number>;
  /** The main film's length in seconds. */
  oldDur: number;
}

export function warpAnchors(a: WarpInput): Array<[number, number]> {
  const ids = Object.keys(a.oldStarts).sort((x, y) => a.oldStarts[x]! - a.oldStarts[y]!);
  if (ids.length === 0) throw new KnownFailure("The main film has no voice lines to follow.");
  for (const id of ids) if (!(a.newLengths[id]! > 0)) throw new KnownFailure(`The new voice has no line ${id}.`);
  const out: Array<[number, number]> = [];
  const first = a.oldStarts[ids[0]!]!;
  if (first > 0) out.push([0, 0]);
  let at = first; // the first line starts where it did
  ids.forEach((id, i) => {
    out.push([at, a.oldStarts[id]!]);
    const next = ids[i + 1];
    // The silence after a line is the main film's own, so the pacing between lines stays.
    if (next) at += a.newLengths[id]! + Math.max(a.oldStarts[next]! - a.oldStarts[id]! - a.oldLengths[id]!, MIN_GAP_S);
  });
  const last = ids.at(-1)!;
  const oldEnd = a.oldStarts[last]! + a.oldLengths[last]!;
  const newEnd = at + a.newLengths[last]!;
  out.push([newEnd, oldEnd]);
  // What follows the last line (a closing picture, a hold) keeps its length.
  if (a.oldDur > oldEnd) out.push([newEnd + (a.oldDur - oldEnd), a.oldDur]);
  return out;
}
