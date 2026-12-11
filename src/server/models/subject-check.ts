import { z } from "zod";

// SECURITY CONTROL: the app, not the drawing AI, decides whether the film used the picked model. The page's loader
// (kit real.js loadSubject) reports each still frame from the live scene graph; still.mjs writes it as subject-report.json.

const reportSchema = z.array(z.object({
  t: z.number(),
  hidden: z.array(z.number()).max(100),
  visibleShare: z.number().min(0).max(1),
  onScreen: z.number().min(0).max(1),
})).min(1).max(100);

const MAX_HIDDEN = 1;
const MIN_VISIBLE = 0.7;
const MIN_ON_SCREEN = 0.02;

/** Why the drawing did not use the subject model as asked, or null when it did. */
export function subjectProblem(report: unknown): string | null {
  const r = reportSchema.safeParse(report);
  if (!r.success) return "The film does not use the subject model you picked.";
  const frames = r.data;
  if (frames.some((f) => f.hidden.length > MAX_HIDDEN)) return "More than one piece of the subject model is hidden.";
  if (frames.some((f) => f.visibleShare < MIN_VISIBLE)) return "Most of the subject model is hidden.";
  if (frames.filter((f) => f.onScreen >= MIN_ON_SCREEN).length * 2 < frames.length) return "The subject model is off screen in most frames.";
  return null;
}
