import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createVideoRow } from "@/server/db/videos";
import { listWatermarks, loadWatermarkForVideo, saveWatermark } from "@/server/db/watermark";
import { withTestDb, type TestDb } from "../support/db";
import { pngHeader } from "../support/png-header";

let db: TestDb;
beforeAll(async () => { db = await withTestDb(); });
beforeEach(async () => { await db.reset(); });
afterAll(async () => { await db?.stop(); });

const actor = { kind: "session" as const, sessionId: "01890f3e-1111-7222-8333-123456789abc" };
const logo = pngHeader(300, 100);
async function channel(): Promise<string> {
  const a = await db.ownerPool.query<{ id: string }>("insert into google_accounts (google_sub, email) values ('sub-1', 'a@example.com') returning id");
  const c = await db.ownerPool.query<{ id: string }>("insert into youtube_channels (google_account_id, channel_id, title, token_secret_name, status) values ($1, 'UC-test', 'T', 'tok-1', 'connected') returning id", [a.rows[0]!.id]);
  return c.rows[0]!.id;
}
const video = async (channelId: string | null) => (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: "t", notes: null, channelId })).id;

describe("channel watermark", () => {
  it("saves a logo, keeps it when only the corner changes, and removes it", async () => {
    const id = await channel();
    const v = await video("UC-test");
    expect(await loadWatermarkForVideo(db.pool, v)).toBeNull();
    expect(await saveWatermark(db.pool, id, { kind: "logo", corner: "top-right", text: "", png: logo }, actor)).toEqual({ ok: true });
    expect(await loadWatermarkForVideo(db.pool, v)).toEqual({ kind: "logo", corner: "top-right", text: "", png: logo });
    expect(await saveWatermark(db.pool, id, { kind: "logo", corner: "bottom-left", text: "", png: null }, actor)).toEqual({ ok: true });
    expect(await loadWatermarkForVideo(db.pool, v)).toEqual({ kind: "logo", corner: "bottom-left", text: "", png: logo });
    expect((await listWatermarks(db.pool)).get(id)?.corner).toBe("bottom-left");
    expect(await saveWatermark(db.pool, id, { kind: "none", corner: "top-right", text: "", png: null }, actor)).toEqual({ ok: true });
    expect(await loadWatermarkForVideo(db.pool, v)).toBeNull();
    expect((await listWatermarks(db.pool)).size).toBe(0);
  });
  it("refuses a logo without a picture, a film with no channel has no mark, and only the owner may save", async () => {
    const id = await channel();
    expect((await saveWatermark(db.pool, id, { kind: "text", corner: "top-right", text: "Name", png: logo }, actor)).ok).toBe(true);
    // A saved text picture is not a logo.
    expect((await saveWatermark(db.pool, id, { kind: "logo", corner: "top-right", text: "", png: null }, actor)).ok).toBe(false);
    expect(await loadWatermarkForVideo(db.pool, await video(null))).toBeNull();
    expect((await saveWatermark(db.pool, id, { kind: "none", corner: "top-right", text: "", png: null }, { kind: "api_token" } as never)).ok).toBe(false);
    expect((await listWatermarks(db.pool)).size).toBe(1);
  });
});
