import type pg from "pg";

/** The worker checks every 30 s; a report older than this is treated as no report, so a stopped worker reads as "cannot". */
const FRESH_S = 120;
const NOT_CHECKED = "3D is not ready: the studio's worker has not checked this computer in the last two minutes. Wait a moment and reload.";

/** `problem` is why the computer cannot draw 3D now, or null when it can. */
export async function saveFilm3dCheck(db: pg.Pool, problem: string | null): Promise<void> {
  await db.query(
    "insert into worker_film3d (id, problem, at) values (true, $1, now()) on conflict (id) do update set problem = excluded.problem, at = excluded.at",
    [problem],
  );
}

/** Why a 3D film cannot be started now, or null. */
export async function film3dProblem(db: pg.Pool): Promise<string | null> {
  const r = await db.query<{ problem: string | null; fresh: boolean }>("select problem, at > now() - make_interval(secs => $1) as fresh from worker_film3d where id", [FRESH_S]);
  const row = r.rows[0];
  return row?.fresh ? row.problem : NOT_CHECKED;
}
