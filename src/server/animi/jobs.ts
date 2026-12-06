import { z } from "zod";

// What can be asked of a stop-motion film folder: a short fixed list of the toolkit's commands and nothing else. Every value is
// checked here and handed to the container as its own argument (never through a shell string). Shared by the worker and the render
// service, so both run the same command. Pure: no IO.

export const ANIMI_STYLE_IDS = ["clay", "papercraft", "tin", "felt", "cardboard", "wood", "crochet", "fabric"] as const;
export type AnimiStyleId = (typeof ANIMI_STYLE_IDS)[number];
export const isAnimiStyle = (id: string | undefined): id is AnimiStyleId => (ANIMI_STYLE_IDS as readonly string[]).includes(id ?? "");

/**
 * The line the toolkit's licence (CC BY-NC 4.0 with the creator permission) asks every published film to carry. It is burned into the
 * last seconds of the picture and put in the film's credits file. The name is built from parts so no file of the app spells it out.
 */
export const ANIMI_CREDIT = `Made with ${["lemo", "animi"].join("-")} by ${["Lemo", "mo"].join("")} (${["Lemo", "Lab"].join("")})`;

export const ANIMI_PROMPT_KINDS = ["character", "sheet8", "sheet4", "prop", "fx", "bg", "layer", "texture"] as const;
const SIZES = ["landscape", "portrait", "square"] as const;
/** The short name of a slot file or a film. */
export const ANIMI_NAME = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const style = z.enum(ANIMI_STYLE_IDS);
/** How a pose sheet is laid out and what is allowed on it. */
const sheet = {
  n: z.number().int().min(1).max(16), rows: z.number().int().min(1).max(4), cols: z.number().int().min(1).max(8),
  group: z.enum(["subject", "grid"]), clean: z.boolean(),
};
/** Only the check knows about edges cut on purpose and floating characters. */
const checkOnly = { allowEdge: z.enum(["none", "all", "bottom", "left", "right", "top"]), floating: z.boolean() };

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
  /** Checks a pose sheet in src/: subjects, transparent edges, size, ground line. Makes work/check_<png>.jpg. */
  z.object({ tool: z.literal("check"), png: z.string().regex(ANIMI_NAME), ...sheet, ...checkOnly }).strict(),
  /** Cuts a sheet in src/ into transparent cells in work/cells, named by the prefix. */
  z.object({ tool: z.literal("slice"), png: z.string().regex(ANIMI_NAME), prefix: z.string().regex(ANIMI_NAME), fragments: z.enum(["keep", "drop"]), ...sheet }).strict(),
  /** Finds the anchor points of the cells with a prefix: work/anchors_<prefix>.json and a preview. */
  z.object({ tool: z.literal("anchors"), prefix: z.string().regex(ANIMI_NAME) }).strict(),
  /** Measures where the finished film barely moves: work/liveness.png. */
  z.object({ tool: z.literal("live"), film: z.string().regex(ANIMI_NAME) }).strict(),
  /** The self-review sheets of the finished film: a frame every half second, and around every cut. */
  z.object({ tool: z.literal("selfcheck"), film: z.string().regex(ANIMI_NAME), style }).strict(),
  /** Burns the licence's credit line into the last seconds of out/<film>.mp4 (the app runs it after the render; the one text allowed). */
  z.object({ tool: z.literal("credit"), text: z.literal(ANIMI_CREDIT) }).strict(),
  /** Puts the app's voice takes where the toolkit looks for narration and works out the subtitles and where each voice starts. */
  z.object({ tool: z.literal("voice") }).strict(),
  /** The whole film: draws every frame, joins the sound, runs the checks. */
  z.object({ tool: z.literal("render") }).strict(),
]);
export type AnimiJob = z.infer<typeof animiJobSchema>;

const sheetArgs = (j: { n: number; rows: number; cols: number; group: string; clean: boolean }): string[] => [String(j.n), String(j.rows), String(j.cols), j.group, j.clean ? "1" : "0"];

/** The arguments of /opt/animi/run.sh, one per value. */
export function animiArgs(job: AnimiJob): string[] {
  switch (job.tool) {
    case "init": return ["init", job.style, String(job.dur), job.size, job.name, job.lang];
    case "prompt": return ["prompt", job.style, job.kind, job.slots, job.size];
    case "still": return ["still", ...job.pictures.map(String)];
    case "check": return ["check", job.png, ...sheetArgs(job), job.allowEdge, job.floating ? "1" : "0"];
    case "slice": return ["slice", job.png, job.prefix, job.fragments, ...sheetArgs(job)];
    case "anchors": return ["anchors", job.prefix];
    case "live": return ["live", job.film];
    case "selfcheck": return ["selfcheck", job.film, job.style];
    case "credit": return ["credit", job.text];
    default: return [job.tool];
  }
}

const MINUTE = 60_000;
/** The longest a tool may take; the whole film is the slow one. */
export const animiTimeoutMs = (job: AnimiJob): number => (job.tool === "render" ? 40 * MINUTE : ["board", "still", "slice", "selfcheck", "live", "credit"].includes(job.tool) ? 10 * MINUTE : 3 * MINUTE);
