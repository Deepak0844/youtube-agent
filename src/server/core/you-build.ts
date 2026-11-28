// "You build ___" films (spec 2026-11-29): the brief sent to the session, the script file it must save, and which lines may be voiced. Pure: no IO.
import { z } from "zod";

export const YOU_BUILD_CAP_INR = 500;
export const YOU_BUILD_FILES = { script: "youbuild/script.json", still: "youbuild/still.png" } as const;

const unique = (lines: Array<{ id: string }>) => new Set(lines.map((l) => l.id)).size === lines.length;
export const youBuildScriptSchema = z.object({
  lines: z.array(z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/), text: z.string().trim().min(1).max(1000) })).min(1).max(40).refine(unique, "line ids must be unique"),
  sources: z.array(z.object({ claim: z.string().trim().min(1).max(500), confidence: z.enum(["good", "medium", "weak"]), url: z.url({ protocol: /^https$/ }).max(2000) })).min(1).max(40),
  invented: z.array(z.string().trim().min(1).max(500)).max(20),
});
export type YouBuildScript = z.infer<typeof youBuildScriptSchema>;

export function parseYouBuildScript(text: string): YouBuildScript | null {
  try {
    const r = youBuildScriptSchema.safeParse(JSON.parse(text));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

const plain = (s: string) => s.trim().replace(/\s+/g, " ");

/** The id of the first line that is not one of the approved lines, or null when all are. */
export function unapprovedLine(approved: YouBuildScript, lines: Array<{ id: string; text: string }>): string | null {
  const byId = new Map(approved.lines.map((l) => [l.id, plain(l.text)]));
  return lines.find((l) => byId.get(l.id) !== plain(l.text))?.id ?? null;
}

/** The You build part of the opening message, in the words of the owner's own chat brief. Keep it short: long rule lists made earlier films worse. */
export function youBuildBrief(language: "en" | "ta"): string[] {
  return [
    'Make a "You build" film. Pick a look that suits this topic.',
    "Look: one continuous world with no hard cuts. One-word captions near the top, clear of the Shorts buttons. Small labels for terms, no more than two at once.",
    'Script: speak to "you" as the builder. Start from something small and familiar and grow it into something big. Start with a naive design that fails. Each fix creates the next problem. Name each term after we see it. Add one true human story and one surprising true fact. End with "you have built it". Check every fact. Mark anything you invent for the pictures. Do not copy another channel\'s script, titles or pictures.',
    language === "ta" ? 'Write in Tamil, about 70 seconds when spoken. End with the Tamil for "you have built it".' : "About 180 words.",
    'STOP 1: save youbuild/script.json as {"lines":[{"id","text"}],"sources":[{"claim","confidence":"good|medium|weak","url"}],"invented":["..."]}. Then end your turn and wait for approval in the app.',
    "STOP 2: after the script is approved, render one still frame with the real drawing code and save it as youbuild/still.png. Then end your turn and wait for approval in the app.",
    "Do not make the voice or the film before both are approved. If you change either file, wait for approval again.",
    'In lines.json use the approved ids and text. To change only how a hard word or number is spoken, add "say" to that line. To redo one line, change its "say".',
    "The voice can be slow: run ./lemo-voice in the background and wait for it to finish.",
  ];
}
