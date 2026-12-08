// Instagram post rows: queue, cancel, reschedule, claim. Every Instagram post is public, so a row exists only because the
// owner clicked Post now or saved a schedule. claimPost is the one door into `posting`: a single conditional update, so
// two workers or two clicks can never both run one post.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import type pg from "pg";
import { canonicalJson, sha256Hex } from "@/server/core/content-hash";
import { istInputToDate, scheduleProblem } from "@/server/core/instagram-rules";
import { IG_CAPTION_MAX, instagramFull, type InstagramText } from "@/server/core/seo";
import { recordAudit } from "@/server/db/audit";
import { addContentIfLatest, latestContent } from "@/server/db/videos";
import { hashStoredFile, openStoredFile } from "@/server/storage/hash-file";

export type PostState = "scheduled" | "posting" | "posted" | "failed" | "missed" | "blocked" | "cancelled" | "check_instagram";
export interface NewPost { videoId: string; accountId: string; kind: "now" | "scheduled"; dueAt: Date; caption: string; fileSha256: string; coverPath?: string | null; again?: boolean }

export async function createPost(pool: pg.Pool, p: NewPost): Promise<{ id: string } | { error: string }> {
  // A public post cannot be taken back: a second post of the same Short to the same account needs the owner to have seen the
  // "Already posted" warning (again), so a stale tab or a second click cannot post it twice.
  if (!p.again) {
    const done = await pool.query<{ username: string }>(
      "select a.username from instagram_posts p join instagram_accounts a on a.id = p.account_id where p.video_id = $1 and p.account_id = $2 and p.state in ('posted','check_instagram') limit 1",
      [p.videoId, p.accountId],
    );
    if (done.rows[0]) return { error: `This Short is already on @${done.rows[0].username} (or may be). Reload the page to see it, and confirm again to post it a second time.` };
  }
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
  try {
    const r = await pool.query(
      "update instagram_posts set state = 'scheduled', due_at = $2, kind = $3, reason = null, updated_at = now() where id = $1 and state in ('scheduled','missed','blocked')",
      [id, dueAt, kind],
    );
    return (r.rowCount ?? 0) > 0;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") return false; // the same Short already waits for that account
    throw e;
  }
}

/** scheduled -> posting, once. Returns the attempt id the runner must match on every later write, or null. */
export async function claimPost(pool: pg.Pool, id: string): Promise<{ attemptId: string; caption: string } | null> {
  const attemptId = randomUUID();
  // The caption comes back from the claim itself, so an edit saved just before it is the one posted.
  const r = await pool.query<{ caption: string }>("update instagram_posts set state = 'posting', attempt_id = $2, updated_at = now() where id = $1 and state = 'scheduled' returning caption", [id, attemptId]);
  return r.rows[0] ? { attemptId, caption: r.rows[0].caption } : null;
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

/** Where the owner's chosen Reel cover is kept (storage-relative). One per Short; saving again replaces it. */
export const REEL_COVER_PATH = (videoId: string) => `instagram/${videoId}/cover.jpg`;
const COVER_MAX_BYTES = 8 * 1024 * 1024;

export async function saveReelCover(root: string, videoId: string, jpeg: Buffer): Promise<{ ok: true } | { ok: false; error: string }> {
  if (jpeg.length < 3 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff) return { ok: false, error: "The cover must be a JPEG." };
  if (jpeg.length >= COVER_MAX_BYTES) return { ok: false, error: "The cover must be under 8 MB." };
  const dest = path.join(root, REEL_COVER_PATH(videoId));
  await mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${randomUUID()}.tmp`;
  await writeFile(tmp, jpeg, { flag: "wx" });
  await rename(tmp, dest);
  return { ok: true };
}

/**
 * What the tab's Post now / Schedule does, all read on the server: the Short's Instagram text, its video file's real hash,
 * and the saved cover. Nothing from the browser except which video, which account, and the IST time.
 */
export async function queueInstagramPost(
  pool: pg.Pool,
  root: string,
  a: { videoId: string; accountId: string; again?: boolean } & ({ kind: "now" } | { kind: "scheduled"; dueAtIst: string }),
  now: Date,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const v = await pool.query<{ format: string }>("select format from videos where id = $1", [a.videoId]);
  if (v.rows[0]?.format !== "short") return { ok: false, error: "Only Shorts can be posted as Reels." };
  let dueAt = now;
  if (a.kind === "scheduled") {
    const problem = scheduleProblem(a.dueAtIst, now);
    if (problem) return { ok: false, error: problem };
    dueAt = istInputToDate(a.dueAtIst)!;
  }
  const titles = await latestContent(pool, a.videoId, "titles");
  const ig = (titles?.body as { instagram?: Partial<InstagramText> } | null)?.instagram;
  if (!ig || typeof ig.title !== "string" || typeof ig.caption !== "string" || !Array.isArray(ig.hashtags)) return { ok: false, error: "Write the Instagram text first." };
  const caption = instagramFull(ig as InstagramText);
  if ([...caption].length > IG_CAPTION_MAX) return { ok: false, error: "The caption is over Instagram's 2200 characters. Regenerate the text." };
  let file: ShortFile;
  try {
    file = await readShortFile(pool, root, a.videoId);
  } catch {
    return { ok: false, error: "This Short has no video file yet." };
  }
  const cover = existsSync(path.join(root, REEL_COVER_PATH(a.videoId))) ? REEL_COVER_PATH(a.videoId) : null;
  const r = await createPost(pool, { videoId: a.videoId, accountId: a.accountId, kind: a.kind, dueAt, caption, fileSha256: file.sha256, coverPath: cover, again: a.again === true });
  return "error" in r ? { ok: false, error: r.error } : { ok: true };
}

/**
 * The owner's own title, caption and hashtags: a new `titles` version, and every post still waiting gets the new caption.
 * Only Instagram's own limits are checked; the writing rules for the model do not bind the owner.
 */
export async function saveInstagramText(
  pool: pg.Pool,
  videoId: string,
  edit: { title: string; caption: string; hashtags: string },
): Promise<{ ok: true; waiting: number } | { ok: false; error: string }> {
  const latest = await latestContent(pool, videoId, "titles");
  const body = latest?.body as { instagram?: InstagramText } | null | undefined;
  if (!latest || !body?.instagram) return { ok: false, error: "Write the Instagram text first." };
  const title = edit.title.trim();
  const text = edit.caption.replace(/\r\n?/g, "\n").trim();
  const hashtags = edit.hashtags.split(/[\s,#]+/).filter(Boolean).map((h) => `#${h}`);
  if (!title || title.includes("\n")) return { ok: false, error: "Give a title on one line." };
  if (!text) return { ok: false, error: "Give a caption." };
  if (hashtags.length > IG_HASHTAG_LIMIT) return { ok: false, error: `Instagram allows ${IG_HASHTAG_LIMIT} hashtags at most.` };
  const instagram: InstagramText = { ...body.instagram, title, caption: text, hashtags };
  const caption = instagramFull(instagram);
  if ([...caption].length > IG_CAPTION_MAX) return { ok: false, error: `Title, caption and hashtags together must be ${IG_CAPTION_MAX} characters or fewer.` };
  const next = { ...body, instagram };
  const added = await addContentIfLatest(pool, videoId, "titles", { body: next, sha256: sha256Hex(canonicalJson(next)) }, latest.id);
  if (!added) return { ok: false, error: "The text changed meanwhile. Reload the page and try again." };
  const r = await pool.query("update instagram_posts set caption = $2, updated_at = now() where video_id = $1 and state in ('scheduled','missed','blocked')", [videoId, caption]);
  await recordAudit(pool, "instagram.text_edited", { videoId, version: added.version, waiting: r.rowCount ?? 0 });
  return { ok: true, waiting: r.rowCount ?? 0 };
}

const IG_HASHTAG_LIMIT = 30;

export interface PostView { id: string; username: string; state: PostState; kind: "now" | "scheduled"; dueAt: Date; permalink: string | null; reason: string | null }

export async function listPostsForVideo(pool: Pick<pg.Pool, "query">, videoId: string): Promise<PostView[]> {
  const { rows } = await pool.query<{ id: string; username: string; state: PostState; kind: "now" | "scheduled"; due_at: Date; permalink: string | null; reason: string | null }>(
    `select p.id, a.username, p.state, p.kind, p.due_at, p.permalink, p.reason from instagram_posts p join instagram_accounts a on a.id = p.account_id
      where p.video_id = $1 order by p.created_at desc limit 20`,
    [videoId],
  );
  return rows.map((r) => ({ id: r.id, username: r.username, state: r.state, kind: r.kind, dueAt: r.due_at, permalink: r.permalink, reason: r.reason }));
}
