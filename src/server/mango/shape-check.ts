import { ladderProblems, parseTurns } from "./ladder";
import { parseRiddle, riddleProblems } from "./riddle";
import { parseStory, storyProblems } from "./story";
import { taleProblems } from "./tale";
import type { FilmHook } from "./prompts";
import type { FilmLine } from "./voice";

/** The file the AI writes beside lines.json for each script shape that has one. */
export const SIDECAR = { ladder: "film/TURNS.json", story: "film/STORY.json", tale: "film/STORY.json", riddle: "film/RIDDLE.json" } as const;

/** Problems with a shape's sidecar file against the narration; empty = it passes. A missing file is a problem the repair run can fix. */
export function shapeProblems(shape: keyof typeof SIDECAR, raw: string | null, lines: readonly FilmLine[], hook?: FilmHook, minTurns?: number): string[] {
  if (!raw) return [`${SIDECAR[shape]} is missing: write it beside lines.json.`];
  if (shape === "ladder") {
    const t = parseTurns(raw);
    return t.ok ? ladderProblems({ turns: t.value, lines, ...(hook && { hook }), ...(minTurns && { minTurns }) }) : [t.problem];
  }
  if (shape === "tale") return taleProblems(raw, lines);
  if (shape === "riddle") {
    const r = parseRiddle(raw);
    return r.ok ? riddleProblems({ riddle: r.value, lines }) : [r.problem];
  }
  const s = parseStory(raw);
  return s.ok ? storyProblems({ story: s.value, lines }) : [s.problem];
}
