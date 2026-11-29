import { lstat, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import type pg from "pg";
import { getMigratePool } from "@/server/db/pool";
import { safeJoin } from "@/server/storage/paths";

// One-off clean-up before the lemo engine (plan Part 0, Task 0.1; owner 2026-11-29: delete everything).
// Deletes every video created before a cutoff, every row that hangs off it (also the append-only approvals, content
// and money rows, which is why it runs as the owner role), and its folders on disk. YouTube is never called: published
// videos stay on YouTube. Refuses to run for real without a backup. Rows go in one transaction; files only after commit.

export interface DeleteOpts {
  dryRun: boolean;
  /** A backup folder from backupNow (must hold a non-empty db.dump). */
  backupPath: string;
  /** Storage root (holds videos/<id>/). */
  root: string;
  /** Only videos created before this moment. */
  createdBefore: Date;
  /** Optional lemo films folder (holds <id>/). */
  lemoRoot?: string;
}
export interface DeleteResult {
  videos: number;
  files: number;
  published: { id: string; title: string; youtubeUrl: string }[];
}

type Q = Pick<pg.PoolClient, "query">;
interface Fk { child: string; childCols: string[]; parentCols: string[]; action: string }

const ident = (c: string) => `"${c.replace(/"/g, '""')}"`;

async function foreignKeysTo(c: Q, table: string): Promise<Fk[]> {
  const r = await c.query<{ child: string; child_cols: string[]; parent_cols: string[]; action: string }>(
    `select con.conrelid::regclass::text as child, con.confdeltype as action,
            array(select a.attname::text from unnest(con.conkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.n order by k.i) as child_cols,
            array(select a.attname::text from unnest(con.confkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.n order by k.i) as parent_cols
       from pg_constraint con where con.contype = 'f' and con.confrelid = $1::regclass`,
    [table],
  );
  return r.rows.map((x) => ({ child: x.child, childCols: x.child_cols, parentCols: x.parent_cols, action: x.action }));
}

/** Deletes the rows of `table` matching `cond`, children first. Cascade, restrict and no-action children are removed
 * explicitly (a cascaded child can itself be held by a restrict grandchild); set-null and set-default are left to Postgres. */
async function purge(c: Q, table: string, cond: string, params: unknown[], depth = 0): Promise<void> {
  if (depth > 20) throw new Error(`foreign keys nest too deep below ${table}`);
  for (const fk of await foreignKeysTo(c, table)) {
    if (!["c", "r", "a"].includes(fk.action) || fk.child === table) continue;
    const childCond = `(${fk.childCols.map(ident).join(", ")}) in (select ${fk.parentCols.map(ident).join(", ")} from ${table} where ${cond})`;
    await purge(c, fk.child, childCond, params, depth + 1);
  }
  await c.query(`delete from ${table} where ${cond}`, params);
}

/** Tables with a plain video_id column that no foreign key guards (uploads, events...). */
async function looseVideoIdTables(c: Q): Promise<string[]> {
  const r = await c.query<{ t: string }>(
    `select a.attrelid::regclass::text as t from pg_attribute a join pg_class cl on cl.oid = a.attrelid join pg_namespace n on n.oid = cl.relnamespace
      where a.attname = 'video_id' and not a.attisdropped and cl.relkind = 'r' and n.nspname = 'public'
        and not exists (select 1 from pg_constraint con where con.contype = 'f' and con.conrelid = a.attrelid and a.attnum = any(con.conkey))`,
  );
  return r.rows.map((x) => x.t);
}

async function present(p: string | null): Promise<boolean> {
  return p !== null && (await lstat(p).catch(() => null)) !== null;
}

async function folders(o: DeleteOpts, ids: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const id of ids) {
    for (const base of o.lemoRoot ? [[o.root, "videos"], [o.lemoRoot]] : [[o.root, "videos"]]) {
      const p = await safeJoin(base[0]!, ...base.slice(1), id).catch(() => null);
      if (await present(p)) out.push(p!);
    }
  }
  return out;
}

export async function deleteOldEngineVideos(db: pg.Pool, o: DeleteOpts): Promise<DeleteResult> {
  if (!o.dryRun) {
    const dump = await readFile(path.join(o.backupPath, "db.dump")).catch(() => null);
    if (!dump || dump.length === 0) throw new Error(`No backup found at ${o.backupPath}. Run the backup first.`);
  }
  const ids = (await db.query<{ id: string }>("select id from videos where created_at < $1 order by created_at", [o.createdBefore])).rows.map((r) => r.id);
  const pub = await db.query<{ id: string; topic: string; youtube_id: string }>(
    `select distinct on (u.video_id) u.video_id as id, v.topic, u.youtube_id from uploads u join videos v on v.id = u.video_id
      where u.youtube_id is not null and u.video_id = any($1::uuid[]) order by u.video_id, u.finished_at desc nulls last`,
    [ids],
  );
  const published = pub.rows.map((r) => ({ id: r.id, title: r.topic, youtubeUrl: `https://www.youtube.com/watch?v=${r.youtube_id}` }));
  const dirs = await folders(o, ids);
  const result = { videos: ids.length, files: dirs.length, published };
  if (o.dryRun || ids.length === 0) return result;

  const c = await db.connect();
  try {
    await c.query("begin");
    const cond = "id = any($1::uuid[])";
    for (const t of await looseVideoIdTables(c)) await purge(c, t, "video_id::text = any($1::text[])", [ids]); // some loose columns are text
    await purge(c, "videos", cond, [ids]);
    await c.query("commit");
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
  for (const d of dirs) await rm(d, { recursive: true, force: true });
  return result;
}

const IST = (d: Date) => d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST";

async function main(): Promise<void> {
  const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
  const root = arg("--root") ?? process.env.HOST_STORAGE_ROOT;
  const backupPath = arg("--backup");
  if (!root || !backupPath) throw new Error("usage: delete-old-engine-videos --root <storage> --backup <backup folder> [--lemo-root <films>] [--before <ISO time>]");
  const createdBefore = new Date(arg("--before") ?? Date.now());
  const opts = { root, backupPath, createdBefore, lemoRoot: arg("--lemo-root") };
  const pool = getMigratePool();
  try {
    const dry = await deleteOldEngineVideos(pool, { ...opts, dryRun: true });
    process.stdout.write(`Videos created before ${IST(createdBefore)}: ${dry.videos}, folders on disk: ${dry.files}\n`);
    for (const p of dry.published) process.stdout.write(`  on YouTube (stays there): ${p.title} ${p.youtubeUrl}\n`);
    if (process.argv.includes("--dry-run") || dry.videos === 0) return;
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question("Type DELETE to delete them for good: ");
    rl.close();
    if (answer.trim() !== "DELETE") return void process.stdout.write("Nothing deleted.\n");
    const done = await deleteOldEngineVideos(pool, { ...opts, dryRun: false });
    process.stdout.write(`Deleted ${done.videos} videos and ${done.files} folders.\n`);
  } finally {
    await pool.end().catch(() => undefined);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e: unknown) => {
    process.stderr.write(`failed: ${e instanceof Error ? e.message : "unknown error"}\n`);
    process.exitCode = 1;
  });
}
