import { z } from "zod";

// What can be asked of a stop-motion film folder: a short fixed list of the toolkit's commands and nothing else. Every value is
// checked here and handed to the container as its own argument (never through a shell string). Shared by the worker and the render
// service, so both run the same command. Pure: no IO.

export const ANIMI_STYLE_IDS = ["clay", "papercraft", "tin", "felt", "cardboard", "wood", "crochet", "fabric"] as const;
export type AnimiStyleId = (typeof ANIMI_STYLE_IDS)[number];
export const isAnimiStyle = (id: string | undefined): id is AnimiStyleId => (ANIMI_STYLE_IDS as readonly string[]).includes(id ?? "");

export const ANIMI_PROMPT_KINDS = ["character", "sheet8", "sheet4", "prop", "fx", "bg", "layer", "texture"] as const;
const SIZES = ["landscape", "portrait", "square"] as const;
/** The short name of a slot file or a film. */
export const ANIMI_NAME = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const style = z.enum(ANIMI_STYLE_IDS);

export const animiJobSchema = z.discriminatedUnion("tool", [
  /** Lists the styles: also the smallest check that the container works. */
  z.object({ tool: z.literal("styles") }).strict(),
  /** Sets up the film folder: sound sheet and tools/film.py. Existing files stay. */
  z.object({ tool: z.literal("init"), style, dur: z.number().finite().min(14).max(120), size: z.enum(SIZES), name: z.string().regex(ANIMI_NAME), lang: z.enum(["en", "zh"]) }).strict(),
  /** Builds prompts/<slots>.txt from the style's template and prompts/<slots>.slots.txt. */
  z.object({ tool: z.literal("prompt"), style, kind: z.enum(ANIMI_PROMPT_KINDS), slots: z.string().regex(ANIMI_NAME), size: z.enum(SIZES) }).strict(),
  /** The checks that need no pictures: timing, shots, missing images. */
  z.object({ tool: z.literal("lint") }).strict(),
  /** The storyboard: every drawing small, on one sheet and a short video. */
  z.object({ tool: z.literal("board") }).strict(),
  /** Full-size stills of some drawings. */
  z.object({ tool: z.literal("still"), pictures: z.array(z.number().int().min(0).max(5000)).min(1).max(12) }).strict(),
  /** The whole film: draws every frame, joins the sound, runs the checks. */
  z.object({ tool: z.literal("render") }).strict(),
]);
export type AnimiJob = z.infer<typeof animiJobSchema>;

/** The arguments of /opt/animi/run.sh, one per value. */
export function animiArgs(job: AnimiJob): string[] {
  switch (job.tool) {
    case "init": return ["init", job.style, String(job.dur), job.size, job.name, job.lang];
    case "prompt": return ["prompt", job.style, job.kind, job.slots, job.size];
    case "still": return ["still", ...job.pictures.map(String)];
    default: return [job.tool];
  }
}

const MINUTE = 60_000;
/** The longest a tool may take; the whole film is the slow one. */
export const animiTimeoutMs = (job: AnimiJob): number => (job.tool === "render" ? 40 * MINUTE : job.tool === "board" || job.tool === "still" ? 10 * MINUTE : 3 * MINUTE);
