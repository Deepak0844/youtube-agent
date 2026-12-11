import { z } from "zod";
import { isOpen3d } from "@/server/core/film-form";
import type { Db } from "@/server/db/stages";
import type { FilmRow } from "@/server/db/films";
import { kitVersionOf } from "@/server/mango/anything-renderer";

// The film's subject model: the owner picks it on the script step, the worker prepares it in the box, and the drawing must use it.
// Stored in films.subject (migration 0138). Only the app writes it; a value that does not read back is treated as no pick.

const triple = z.tuple([z.number(), z.number(), z.number()]);
const pieceSchema = z.object({ n: z.number().int().min(1).max(30), node: z.number().int().min(0), triangles: z.number().int().min(0), size: triple, center: triple });
const text = (max: number) => z.string().max(max);
export const subjectModelSchema = z.object({
  id: z.string().regex(/^(sketchfab|nasa|polyhaven):[\w-]{1,80}$/),
  source: z.enum(["sketchfab", "nasa", "polyhaven"]),
  name: text(200), author: text(200), licence: z.enum(["CC0", "CC-BY", "public domain"]), url: text(500),
  triangles: z.number().int().min(0), size: triple, pieces: z.array(pieceSchema).max(30), smallPieces: z.number().int().min(0),
  pictures: z.array(z.string().regex(/^videos\/[\w-]+\/subject\/(front|side|back)\.jpg$/)).max(3),
});
export type SubjectModel = z.infer<typeof subjectModelSchema>;

export const subjectSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("trying"), id: z.string().max(100), words: text(120), stageRunId: z.string().max(64) }),
  z.object({ status: z.literal("ready"), model: subjectModelSchema }),
  z.object({ status: z.literal("failed"), id: z.string().max(100), message: text(600) }),
  z.object({ status: z.literal("chosen"), model: subjectModelSchema }),
  z.object({ status: z.literal("code"), reason: text(300) }),
]);
export type Subject = z.infer<typeof subjectSchema>;

export type SubjectAction =
  | { do: "try"; id: string; words: string; stageRunId: string }
  | { do: "ready"; model: SubjectModel }
  | { do: "fail"; id: string; message: string }
  | { do: "confirm" }
  | { do: "code"; reason: string }
  | { do: "clear" };

const BUSY = "A model is already being prepared.";
const NOT_PREPARING = "That model was not being prepared.";

/** The next subject, or a sentence saying why that cannot happen now. */
export function nextSubject(cur: Subject | null, a: SubjectAction): Subject | null | string {
  switch (a.do) {
    case "try":
      return cur?.status === "trying" ? BUSY : { status: "trying", id: a.id, words: a.words, stageRunId: a.stageRunId };
    case "ready":
      return cur?.status === "trying" && cur.id === a.model.id ? { status: "ready", model: a.model } : NOT_PREPARING;
    case "fail":
      return cur?.status === "trying" && cur.id === a.id ? { status: "failed", id: a.id, message: a.message.slice(0, 600) } : NOT_PREPARING;
    case "confirm":
      return cur?.status === "ready" ? { status: "chosen", model: cur.model } : "Pick a model first.";
    case "code":
      return cur?.status === "trying" ? BUSY : { status: "code", reason: a.reason.trim().slice(0, 300) };
    case "clear":
      return null;
  }
}

/** A kit-2 Anything in 3D main film. A language version uses its main film's drawing and never picks. */
export const needsSubject = (film: Pick<FilmRow, "brief" | "state" | "sourceVideoId">): boolean =>
  isOpen3d(film.brief.style) && film.sourceVideoId === null && kitVersionOf(film.state, null) === 2;

export const subjectDone = (s: Subject | null): boolean => s?.status === "chosen" || s?.status === "code";

export async function loadSubject(db: Db, videoId: string): Promise<Subject | null> {
  const r = await db.query<{ subject: unknown }>("select subject from films where video_id = $1", [videoId]);
  const parsed = subjectSchema.safeParse(r.rows[0]?.subject);
  return parsed.success ? parsed.data : null;
}

/** The saved pick, except that a pick still "trying" whose run is no longer queued or running (it crashed, timed out or was
 *  cancelled) counts as failed: the owner can then try again, pick another or build in code. */
export async function loadLiveSubject(db: Db, videoId: string): Promise<Subject | null> {
  const s = await loadSubject(db, videoId);
  if (s?.status !== "trying") return s;
  const r = await db.query("select 1 from stage_runs where id = $1 and status in ('queued', 'running', 'needs_decision')", [s.stageRunId]);
  return r.rowCount ? s : { status: "failed", id: s.id, message: "Preparing that model stopped. Try again or pick another." };
}

export async function saveSubject(db: Db, videoId: string, s: Subject | null): Promise<void> {
  await db.query("update films set subject = $2::jsonb, updated_at = now() where video_id = $1", [videoId, s === null ? null : JSON.stringify(subjectSchema.parse(s))]);
}
