import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "@/server/core/content-hash";
import { listPostsForVideo, claimPost, queueInstagramPost, saveInstagramText, saveReelCover, REEL_COVER_PATH } from "@/server/db/instagram-posts";
import { addContent } from "@/server/db/videos";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
let root: string;
const BYTES = Buffer.from("MP4");
const SHA = createHash("sha256").update(BYTES).digest("hex");
const IG = { title: "Blue sky, fast", caption: "Air scatters blue light.", hashtags: ["#sky", "#light", "#physics"] };
const now = new Date("2026-12-05T05:00:00Z");
beforeAll(async () => {
  db = await withTestDb();
  root = mkdtempSync(path.join(tmpdir(), "ig-actions-"));
});
afterAll(async () => {
  await db?.stop();
  rmSync(root, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.reset();
});

async function short(o: { ig?: boolean; video?: boolean; format?: "short" | "long" } = {}) {
  const v = (await db.pool.query("insert into videos (format, kind, language, topic) values ($1,'mango','en','t') returning id", [o.format ?? "short"])).rows[0].id as string;
  if (o.ig !== false) {
    const body = { version: 1, scriptHash: "x", keyword: "sky", options: [{ angle: "a", text: "t", checks: [] }], description: "d", descriptionChecks: [], tags: [], pinnedComment: "", instagram: IG };
    await addContent(db.pool, v, "titles", { body, sha256: sha256Hex(`t${v}`) });
  }
  if (o.video !== false) {
    mkdirSync(path.join(root, "v", v), { recursive: true });
    writeFileSync(path.join(root, "v", v, "f.mp4"), BYTES);
    await addContent(db.pool, v, "video", { filePath: `v/${v}/f.mp4`, sha256: SHA });
  }
  return v;
}
async function account(status = "ok") {
  return (
    await db.pool.query(
      "insert into instagram_accounts (ig_user_id, username, way, token_secret_name, token_expires_at, status) values ('1','abc','facebook','x', now() + interval '1 year', $1) returning id",
      [status],
    )
  ).rows[0].id as string;
}
const q = (videoId: string, accountId: string, o: { when?: string } = {}) =>
  queueInstagramPost(db.pool, root, { videoId, accountId, ...(o.when ? { kind: "scheduled", dueAtIst: o.when } : { kind: "now" }) }, now);

describe("queueing an Instagram post from the tab", () => {
  it("Post now queues the full caption and the file's real hash", async () => {
    const v = await short();
    const r = await q(v, await account());
    expect(r).toEqual({ ok: true });
    const row = (await db.pool.query("select caption, file_sha256, kind, cover_path from instagram_posts")).rows[0];
    expect(row).toEqual({ caption: "Blue sky, fast\n\nAir scatters blue light.\n\n#sky #light #physics", file_sha256: SHA, kind: "now", cover_path: null });
  });
  it("a second Post now for the same Short and account is refused", async () => {
    const v = await short();
    const a = await account();
    await q(v, a);
    expect(await q(v, a)).toEqual({ ok: false, error: "This Short is already queued for @abc" });
  });
  it("a schedule in the past is refused with the rule's words", async () => {
    const v = await short();
    expect(await q(v, await account(), { when: "2026-12-05T10:00" })).toEqual({ ok: false, error: "That time is already past. Pick a later time." });
  });
  it("a schedule later today is saved in IST", async () => {
    const v = await short();
    expect(await q(v, await account(), { when: "2026-12-05T18:00" })).toEqual({ ok: true });
    const due = (await db.pool.query("select due_at from instagram_posts")).rows[0].due_at as Date;
    expect(due.toISOString()).toBe("2026-12-05T12:30:00.000Z");
  });
  it("no Instagram text, no video, or a long video is refused", async () => {
    const a = await account();
    expect(await q(await short({ ig: false }), a)).toEqual({ ok: false, error: "Write the Instagram text first." });
    expect(await q(await short({ video: false }), a)).toEqual({ ok: false, error: "This Short has no video file yet." });
    expect(await q(await short({ format: "long" }), a)).toEqual({ ok: false, error: "Only Shorts can be posted as Reels." });
  });
  it("an account that needs reconnecting is refused", async () => {
    const v = await short();
    expect(await q(v, await account("reconnect"))).toEqual({ ok: false, error: "That Instagram account is not connected. Reconnect it in Settings." });
  });
  it("a saved cover is used for the post", async () => {
    const v = await short();
    expect(await saveReelCover(root, v, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]))).toEqual({ ok: true });
    await q(v, await account());
    expect((await db.pool.query("select cover_path from instagram_posts")).rows[0].cover_path).toBe(REEL_COVER_PATH(v));
  });
  it("a cover that is not a JPEG, or too big, is refused and not written", async () => {
    const v = await short();
    expect(await saveReelCover(root, v, Buffer.from("PNG"))).toEqual({ ok: false, error: "The cover must be a JPEG." });
    expect(await saveReelCover(root, v, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(8 * 1024 * 1024)]))).toEqual({ ok: false, error: "The cover must be under 8 MB." });
    expect(existsSync(path.join(root, REEL_COVER_PATH(v)))).toBe(false);
  });
  it("lists the posts for a video with the account name", async () => {
    const v = await short();
    await q(v, await account());
    const list = await listPostsForVideo(db.pool, v);
    expect(list).toEqual([expect.objectContaining({ username: "abc", state: "scheduled", kind: "now", permalink: null, reason: null })]);
  });
});

describe("saveInstagramText", () => {
  const edit = { title: " My title ", caption: "Line one\r\nLine two", hashtags: "sea, #tunnel  roads" };
  const stored = "My title\n\nLine one\nLine two\n\n#sea #tunnel #roads";
  const captions = async () => (await db.pool.query("select caption from instagram_posts")).rows.map((r) => r.caption);

  it("saves a new text version and gives the waiting post the new caption", async () => {
    const v = await short();
    await q(v, await account(), { when: "2026-12-05T18:00" });
    expect(await saveInstagramText(db.pool, v, edit)).toEqual({ ok: true, waiting: 1 });
    expect(await captions()).toEqual([stored]);
    const rows = (await db.pool.query("select body from video_content where video_id = $1 and kind = 'titles' order by version", [v])).rows;
    expect(rows).toHaveLength(2);
    expect(rows[1].body).toMatchObject({ description: "d", instagram: { title: "My title", hashtags: ["#sea", "#tunnel", "#roads"] } });
  });
  it("a post that already started keeps its caption, and a claim returns the caption as it is then", async () => {
    const v = await short();
    await q(v, await account());
    const id = (await db.pool.query("select id from instagram_posts")).rows[0].id as string;
    await db.pool.query("update instagram_posts set caption = 'newest' where id = $1", [id]);
    expect(await claimPost(db.pool, id)).toMatchObject({ caption: "newest" });
    expect(await saveInstagramText(db.pool, v, edit)).toEqual({ ok: true, waiting: 0 });
    expect(await captions()).toEqual(["newest"]);
  });
  it("refuses an empty or too long text and writes nothing", async () => {
    const v = await short();
    expect(await saveInstagramText(db.pool, v, { ...edit, title: " " })).toMatchObject({ ok: false });
    expect(await saveInstagramText(db.pool, v, { ...edit, title: "a\nb" })).toMatchObject({ ok: false });
    expect(await saveInstagramText(db.pool, v, { ...edit, caption: "x".repeat(2200) })).toMatchObject({ ok: false });
    expect(await saveInstagramText(db.pool, v, { ...edit, hashtags: Array.from({ length: 31 }, (_, i) => `t${i}`).join(" ") })).toMatchObject({ ok: false });
    expect(await saveInstagramText(db.pool, await short({ ig: false }), edit)).toEqual({ ok: false, error: "Write the Instagram text first." });
    expect((await db.pool.query("select count(*)::int as n from video_content where video_id = $1 and kind = 'titles'", [v])).rows[0].n).toBe(1);
  });
});
