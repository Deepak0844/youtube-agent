// Instagram post rows: queue, cancel, reschedule, claim. Every Instagram post is public, so a row exists only because the
// owner clicked Post now or saved a schedule. claimPost is the one door into `posting`: a single conditional update, so
// two workers or two clicks can never both run one post.
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Readable } from "node:stream";
import type pg from "pg";
import { recordAudit } from "@/server/db/audit";
import { latestContent } from "@/server/db/videos";
import { hashStoredFile, openStoredFile } from "@/server/storage/hash-file";

export type PostState = "scheduled" | "posting" | "posted" | "failed" | "missed" | "blocked" | "cancelled" | "check_instagram";
export interface NewPost { videoId: string; accountId: string; kind: "now" | "scheduled"; dueAt: Date; caption: string; fileSha256: string; coverPath?: string | null }

export async function createPost(pool: pg.Pool, p: NewPost): Promise<{ id: string } | { error: string }> {
  try {
    const r = await pool.query<{ id: string }>(
      `insert into instagram_posts (video_id, account_id, due_at, kind, state, file_sha256, caption, cover_path)
       select $1, a.id, $3, $4, 'scheduled', $5, $6, $7 from instagram_accounts a where a.id = $2 and a.status = 'ok' returning id`,
      [p.videoId, p.accountId, p.dueAt, p.kind, p.fileSha256, p.caption, p.coverPath ?? null],
    );
    if (!r.rows[0]) return { error: "That Instagram account is not connected. Reconnect it in Settings." };
    await recordAudit(pool, "instagram.post_queued", { postId: r.rows[0].id, videoId: p.videoId, kind: p.kind });
    return { id: r.rows[0].id };
  } catch (e) {
    if ((e as { code?: string }).code !== "23505") throw e;
    const u = await pool.query<{ username: string }>("select username from instagram_accounts where id = $1", [p.accountId]);
    return { error: `This Short is already queued for @${u.rows[0]?.username ?? "that account"}` };
  }
}

/** Only a post that has not started (scheduled, missed or blocked) can be cancelled. */
export async function cancelPost(pool: pg.Pool, id: string): Promise<boolean> {
  const r = await pool.query("update instagram_posts set state = 'cancelled', reason = 'Cancelled', updated_at = now() where id = $1 and state in ('scheduled','missed','blocked')", [id]);
  if (r.rowCount) await recordAudit(pool, "instagram.post_cancelled", { postId: id });
  return (r.rowCount ?? 0) > 0;
}

/** A new time for a waiting or missed post. Back to scheduled; the unique index still stops a second live post. */
export async function reschedulePost(pool: pg.Pool, id: string, dueAt: Date, kind: "now" | "scheduled" = "scheduled"): Promise<boolean> {
  const r = await pool.query(
    "update instagram_posts set state = 'scheduled', due_at = $2, kind = $3, reason = null, updated_at = now() where id = $1 and state in ('scheduled','missed','blocked')",
    [id, dueAt, kind],
  );
  return (r.rowCount ?? 0) > 0;
}

/** scheduled -> posting, once. Returns the attempt id the runner must match on every later write, or null. */
export async function claimPost(pool: pg.Pool, id: string): Promise<{ attemptId: string } | null> {
  const attemptId = randomUUID();
  const r = await pool.query("update instagram_posts set state = 'posting', attempt_id = $2, updated_at = now() where id = $1 and state = 'scheduled'", [id, attemptId]);
  return r.rowCount ? { attemptId } : null;
}

export interface ShortFile { path: string; sha256: string; bytes: number; open(): Promise<Readable> }

/** The Short's newest video file, hashed now. The returned open() re-checks the bytes while they stream. */
export async function readShortFile(pool: pg.Pool, root: string, videoId: string): Promise<ShortFile> {
  const v = await latestContent(pool, videoId, "video");
  if (!v?.filePath) throw new Error("This Short has no video file yet.");
  const rel = v.filePath;
  const h = await hashStoredFile(root, rel);
  return { path: path.join(root, rel), sha256: h.sha256, bytes: h.bytes, open: () => openStoredFile(root, rel, h, { timeoutMs: 6 * 3600_000 }) };
}
