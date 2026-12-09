import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
beforeAll(async () => {
  db = await withTestDb();
});
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
});

async function seed() {
  const v = await db.pool.query("insert into videos (format, kind, language, topic) values ('short','mango','en','t') returning id");
  const a = await db.pool.query(
    "insert into instagram_accounts (ig_user_id, username, way, token_secret_name, token_expires_at) values ('17841','abc','facebook','instagram.17841.token', now() + interval '50 days') returning id",
  );
  return { videoId: v.rows[0].id as string, accountId: a.rows[0].id as string };
}
const addPost = (videoId: string, accountId: string, state: string) =>
  db.pool.query(
    "insert into instagram_posts (video_id, account_id, due_at, kind, state, file_sha256, caption) values ($1,$2,now(),'scheduled',$3,'abc','cap')",
    [videoId, accountId, state],
  );

describe("instagram tables", () => {
  it("refuses a second live post of one video to one account", async () => {
    const { videoId, accountId } = await seed();
    await addPost(videoId, accountId, "scheduled");
    await expect(addPost(videoId, accountId, "scheduled")).rejects.toThrow(/unique|duplicate/i);
    await expect(addPost(videoId, accountId, "posting")).rejects.toThrow(/unique|duplicate/i);
  });
  it("allows a new post after an earlier one was posted", async () => {
    const { videoId, accountId } = await seed();
    await addPost(videoId, accountId, "posted");
    await expect(addPost(videoId, accountId, "scheduled")).resolves.toBeTruthy();
  });
  it("refuses an unknown state and an unknown way", async () => {
    const { videoId, accountId } = await seed();
    await expect(addPost(videoId, accountId, "draft")).rejects.toThrow(/check/i);
    await expect(
      db.pool.query("insert into instagram_accounts (ig_user_id, username, way, token_secret_name, token_expires_at) values ('2','b','tiktok','x', now())"),
    ).rejects.toThrow(/check/i);
  });
  it("keeps at most one Meta app row", async () => {
    await db.pool.query("insert into meta_apps (app_id) values ('1234567890')");
    await expect(db.pool.query("insert into meta_apps (app_id) values ('2234567890')")).rejects.toThrow(/unique|duplicate/i);
  });
});
