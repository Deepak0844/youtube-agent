import { z } from "zod";
import { OBJECT_NAME } from "./model-file";

// What can be asked of a 3D film folder: seven fixed jobs of the helper and nothing else. A list of their own, so the web
// page films' jobs (jobs.ts) stay as they are. Pure: no IO.

export const BLENDER_FPS = 24;
export const MAX_SECONDS = 120;
export const MAX_FRAMES = BLENDER_FPS * MAX_SECONDS;
export const BATCH_FRAMES = 120;

const time = z.number().finite().min(0).max(MAX_SECONDS);
const frame = z.number().int().min(1).max(MAX_FRAMES);

export const blenderJobSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("b_meta") }).strict(),
  z.object({ kind: z.literal("b_stills"), times: z.array(time).min(1).max(24) }).strict(),
  z.object({ kind: z.literal("b_same"), times: z.array(time).min(1).max(4) }).strict(),
  z.object({ kind: z.literal("b_frames"), from: frame, to: frame, total: frame }).strict(),
  z.object({ kind: z.literal("b_encode"), total: frame }).strict(),
  z.object({ kind: z.literal("b_clean") }).strict(),
  z.object({ kind: z.literal("b_object"), name: z.string().regex(OBJECT_NAME) }).strict(),
]).refine((j) => j.kind !== "b_frames" || (j.from <= j.to && j.to < j.from + BATCH_FRAMES && j.to <= j.total), "a batch is at most 120 frames, inside the film");
export type BlenderJob = z.infer<typeof blenderJobSchema>;

/** 3D films are tall only. A film is always built as for 1080x1920; 720x1280 only changes the picture drawn. */
export const BLENDER_SIZES = ["1080x1920", "720x1280"] as const;
export type BlenderSize = (typeof BLENDER_SIZES)[number];
export const blenderRequestSchema = z.object({ videoId: z.uuid(), size: z.enum(BLENDER_SIZES), job: blenderJobSchema }).strict();
export type BlenderRequest = z.infer<typeof blenderRequestSchema>;

/** What a film says about itself (film.py's DUR, EV and TEXTS). It is the AI's output: nothing of it is trusted. */
const textSchema = z.object({ id: z.string().regex(/^[a-z0-9_-]{1,40}$/), text: z.string().trim().min(1).max(120), style: z.enum(["caption", "label"]), t0: time, t1: time }).strict();
export type FilmText = z.infer<typeof textSchema>;
/** A picture the app draws: a film's text, or one of the app's own word captions. */
export type CaptionPicture = { id: string; text: string; style: FilmText["style"] | "word" };
export const LINE_ID = /^[a-z0-9][a-z0-9_-]{0,30}$/;
export const metaSchema = z
  .object({
    dur: z.number().finite().min(1).max(MAX_SECONDS),
    ev: z.array(z.object({ t: time, type: z.string().min(1).max(40) }).catchall(z.number().finite())).max(2000),
    texts: z.array(textSchema).max(80),
    /** film.py's LINES: the second each voice line starts. Absent in films made before word captions. */
    lines: z.record(z.string().regex(LINE_ID), time).optional(),
  })
  .strict()
  .refine((m) => new Set(m.texts.map((t) => t.id)).size === m.texts.length, "TEXTS ids must be different")
  .refine((m) => m.texts.every((t) => t.t0 < t.t1 && t.t1 <= m.dur + 1e-6), "each TEXTS item needs t0 before t1, inside DUR")
  .refine((m) => !m.lines || !m.texts.some((t) => /^w-\d+$/.test(t.id)), "TEXTS ids that start with w- and are numbers are the app's own");
export type FilmMeta = z.infer<typeof metaSchema>;
