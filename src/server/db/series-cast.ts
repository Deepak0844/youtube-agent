import { rename, rm } from "node:fs/promises";
import type pg from "pg";
import { loadFilm } from "@/server/db/films";
import type { Locked } from "@/server/db/series-context";
import { castDir, castProblems, copyCast } from "@/server/mango/cast";
import path from "node:path";

// Approving Part 1 saves its cast with the series. The files are copied before the approval's transaction; the series row is
// written inside it. A cast that cannot be saved never stops the approval: the series page says why.

export type PreparedCast = { seriesId: string; staged: string | null; to: string; locked: Locked; problem: string | null } | null;

export async function prepareCast(db: pg.Pool, root: string, videoId: string): Promise<PreparedCast> {
  const film = await loadFilm(db, videoId);
  const series = film?.brief.series;
  if (!film || series?.role !== "first") return null;
  if (!(await db.query("select 1 from series where id = $1 and cast_saved_at is null", [series.id])).rowCount) return null;
  const { style, size, lang, slowerPct, voice, shape, genre } = film.brief;
  const to = castDir(root, series.id);
  const out = { seriesId: series.id, to, locked: { style, size, lang, slowerPct, voice, shape, genre } };
  const filmDir = path.join(root, "videos", videoId, "mango");
  try {
    const problems = await castProblems(filmDir);
    if (problems.length) return { ...out, staged: null, problem: problems.join(" ").slice(0, 500) };
    const staged = `${to}-${videoId}`;
    await copyCast(path.join(filmDir, "cast"), staged);
    return { ...out, staged, problem: null };
  } catch {
    return { ...out, staged: null, problem: "The cast files could not be copied." };
  }
}

/** Inside the approval's transaction. The first approval wins: a saved cast is never replaced. */
export async function saveCast(client: pg.PoolClient, c: PreparedCast): Promise<void> {
  if (!c) return;
  if (!c.staged) {
    await client.query("update series set cast_problem = $2 where id = $1 and cast_saved_at is null", [c.seriesId, c.problem]);
    return;
  }
  const r = await client.query("update series set cast_saved_at = now(), cast_problem = null, locked = $2::jsonb where id = $1 and cast_saved_at is null", [c.seriesId, JSON.stringify(c.locked)]);
  if (r.rowCount !== 1) return void (await rm(c.staged, { recursive: true, force: true }));
  try {
    await rm(c.to, { recursive: true, force: true });
    await rename(c.staged, c.to);
  } catch {
    await client.query("update series set cast_saved_at = null, locked = null, cast_problem = 'The cast files could not be saved.' where id = $1", [c.seriesId]);
  }
}
