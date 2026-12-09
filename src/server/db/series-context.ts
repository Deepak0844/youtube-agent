import type pg from "pg";
import { longLook, isWide, type GenreId } from "@/server/core/film-form";
import { approvalState } from "@/server/db/approvals";
import { approvedScript } from "@/server/db/stage-content";
import { getSeries } from "@/server/db/series";
import type { FilmBrief } from "@/server/mango/prompts";

// What a series part's film is started with: where it sits, what happened before, and what it may not change. It is frozen into
// the film's brief when it starts; the form can never set it.

/** The settings every part keeps once Part 1's cast is saved. */
export type Locked = Pick<FilmBrief, "style" | "size" | "lang" | "slowerPct" | "voice" | "shape" | "genre">;
export interface PartRef { seriesId: unknown; partNo: unknown; title: unknown; oneLine: unknown }
export type SeriesContext = { ok: true; series: NonNullable<FilmBrief["series"]>; genre: GenreId | null; locked: Locked | null } | { ok: false; message: string };

const STORY_MAX = 3000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANGED = "That part changed. Open it again from its series.";

const LOCKED_WORDS: Record<keyof Locked, string> = { style: "look", size: "shape of the picture", lang: "language", slowerPct: "voice pace", voice: "voice", shape: "script type", genre: "genre" };

/** Why this film may not be made as a part of the series, or null. */
export function partFilmProblem(brief: FilmBrief, genre: GenreId | null, locked: Locked | null): string | null {
  if (!longLook(brief.style)) return "A series needs a 2D look.";
  if (isWide(brief.size)) return "A series is made of tall Shorts.";
  if (genre ? brief.shape !== "tale" || brief.genre !== genre : brief.shape === "tale") return "Pick the script type and genre of this series.";
  const changed = locked && (Object.keys(LOCKED_WORDS) as Array<keyof Locked>).find((k) => (brief[k] ?? null) !== (locked[k] ?? null));
  return changed ? `This series keeps Part 1's settings: the ${LOCKED_WORDS[changed]} cannot change.` : null;
}

async function narration(db: pg.Pool, videoId: string): Promise<string> {
  const approved = await approvedScript(db, videoId);
  const lines = approved.ok ? approved.script.lines : null;
  return Array.isArray(lines) ? lines.map((l: { text?: unknown }) => (typeof l?.text === "string" ? l.text : "")).filter(Boolean).join("\n") : "";
}

export async function seriesContext(db: pg.Pool, ref: PartRef): Promise<SeriesContext> {
  const { seriesId, partNo, title, oneLine } = ref;
  if (typeof seriesId !== "string" || !UUID.test(seriesId)) return { ok: false, message: CHANGED };
  const s = await getSeries(db, seriesId);
  if (!s) return { ok: false, message: CHANGED };
  const parts = s.parts.filter((p) => p.status !== "dropped");
  // Parts move, so the part is found by its words; the number only settles which of two with the same words.
  const same = parts.filter((p) => p.status === "planned" && p.title === title && p.oneLine === oneLine);
  const part = same.find((p) => String(p.partNo) === partNo) ?? same[0];
  if (!part) return { ok: false, message: CHANGED };
  if (s.cap.state === "over") return { ok: false, message: "This series has reached its spend cap." };
  const row = (await db.query<{ genre: GenreId | null; locked: Locked | null; saved: boolean; problem: string | null }>("select genre, locked, cast_saved_at is not null as saved, cast_problem as problem from series where id = $1", [seriesId])).rows[0]!;
  if (!row.saved && !row.problem) {
    for (const p of parts) {
      if (!p.videoId || (p.videoStatus !== "active" && p.videoStatus !== "waiting")) continue;
      if (!(await approvalState(db, p.videoId, "video")).approved) return { ok: false, message: "Part 1 is still being made. Approve it before starting the next part." };
    }
  }
  const at = parts.indexOf(part);
  // With no cast yet, the next film becomes Part 1: only the first part still waiting may be it.
  if (!row.saved && parts.slice(0, at).some((p) => p.status === "planned")) return { ok: false, message: "Start the earlier part first: the first film of a series saves its cast." };
  const earlier = parts.slice(0, at);
  const previous = [...earlier].reverse().find((p) => p.videoId);
  const story = [
    s.premise && `Series idea: ${s.premise}`,
    ...earlier.map((p, i) => `Part ${i + 1}: ${p.title}${p.oneLine ? ` - ${p.oneLine}` : ""}`),
    previous && (await narration(db, previous.videoId!).then((t) => t && `What the previous part said:\n${t}`)),
    `This part: ${part.title}${part.oneLine ? ` - ${part.oneLine}` : ""}`,
  ].filter(Boolean).join("\n");
  return {
    ok: true,
    genre: row.genre,
    locked: row.locked,
    // The end is kept when it is too long: it holds the previous part and this one.
    series: { id: seriesId, partNo: at + 1, partOf: parts.length, last: at === parts.length - 1, role: row.saved ? "next" : "first", story: story.slice(-STORY_MAX) },
  };
}
