import { z } from "zod";
import type { FilmStyle } from "@/server/core/film-form";

// The director check: a fresh AI that never saw the plan or the code looks at two pictures of every spoken line and says
// what a first-time viewer cannot see. Pure helpers only; steps.ts runs it.

export interface Finding { line: string; wrong: string; show: string }

const round = (t: number): number => Math.round(t * 10) / 10;

export const lineTimes = (starts: Record<string, number>, durations: Record<string, number>): Array<{ id: string; t: number }> =>
  Object.entries(starts)
    .flatMap(([id, s]) => [0.5, 0.9].map((part) => ({ id, t: round(s + (durations[id] ?? 0) * part) })))
    .sort((a, b) => a.t - b.t);

const short = z.string().min(1).transform((v) => v.slice(0, 300));
const findings = z.array(z.object({ line: short, wrong: short, show: short }));

/** Null when the answer is not a findings list: the film was then not checked. */
export function parseFindings(text: string | null | undefined): Finding[] | null {
  const from = text?.indexOf("[") ?? -1;
  if (!text || from < 0) return null;
  try {
    const read = findings.safeParse(JSON.parse(text.slice(from, text.lastIndexOf("]") + 1)));
    return read.success ? read.data.slice(0, 12) : null;
  } catch {
    return null;
  }
}

const RAW_MATERIAL = /new\s+THREE\.Mesh(?:Standard|Physical|Basic|Lambert|Phong|Toon)Material\s*\(/g;
const KIT_MATERIAL = /\bmat\.(?:steel|brushed|plastic|rubber|wood|stone|glass|wet|emissive)\s*\(/g;
const withoutComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

/** An Anything in 3D page that builds most of its materials by hand instead of with the kit (./app/real.js). A free check
 *  on the page's own text, never a failed film: it becomes one finding for the redraw. */
export function kitBypass(sources: string[]): Finding | null {
  const text = sources.map(withoutComments).join("\n");
  const raw = text.match(RAW_MATERIAL)?.length ?? 0;
  const kit = text.match(KIT_MATERIAL)?.length ?? 0;
  if (raw < 6 || raw <= kit * 2) return null;
  return {
    line: "kit",
    wrong: `the page builds ${raw} materials by hand and uses the kit's mat.* ${kit} times, so the pictures look like flat toy shapes`,
    show: "make every material with mat.steel, mat.brushed, mat.plastic, mat.rubber, mat.wood, mat.stone, mat.glass, mat.wet or mat.emissive, and every shape with shapes.rbox, lathe, tube or extrude (from ./app/real.js), so surfaces are real and edges are rounded",
  };
}

export const findingsNotes = (f: Finding[]): string => f.map((x) => `- ${x.line}: ${x.wrong}. Show: ${x.show}`).join("\n");

/** The test pictures: the opening, the ending and up to four the AI picked, in story order (6 at most). */
export function lookTimes(picked: number[], lines: Array<{ t: number }>): number[] {
  const ends = lines.length ? [lines[0]!.t, lines.at(-1)!.t] : [];
  const own = [...new Set(picked)].filter((t) => !ends.includes(t)).slice(0, 6 - ends.length);
  return [...new Set([...ends, ...own])].sort((a, b) => a - b);
}

/** What a real-look film is held to as well: a picture breaking any of these is a fault, as if the thing were not shown. */
const REAL_LOOK_CHECK = "This film must look real, never like a toy. Also call it a fault when a line's pictures show: something that takes more than one second to read; a plain flat-colour box or sphere where a real material belongs; a one-colour blob or a close cartoon face for a person; no single bright standout; a dark block or large shape in the bottom fifth, where the captions go; a tilted or cluttered picture; or an animal, plant or organ built from spheres.";

export const reviewPrompt = (topic: string, style?: FilmStyle): string => `Read ref/review/lines.txt and every picture ref/review/sheet-*.jpg. Write no file.
You are seeing a short explainer for the first time, on a phone. Topic: ${topic}
Each spoken line has two pictures side by side: its middle and near its end. A fault counts only if neither picture shows the thing. Pictures run left to right, top to bottom, in the order of lines.txt.
For each line: is the thing being spoken about visible? Would you understand it? Does anything in the picture contradict the story?
Also: is the problem shown, and does the ending show it solved?
Look at the widest pictures. Could people already solve the problem without the thing being explained? If so, say what in the picture lets them.
Report only clear faults, never taste.${style === "anything-3d" ? `\n${REAL_LOOK_CHECK}` : ""}
Answer with JSON only: [{"line":"n03","wrong":"...","show":"..."}], or [] if none.`;

export const redrawPrompt = (f: Finding[]): string => `A viewer who has not seen your plan looked at two pictures of every line and could not see these:
${findingsNotes(f)}
Fix every one in the drawing code, and confirm each with a fresh still. Keep the approved lines, the treatment's order and what already works.`;
