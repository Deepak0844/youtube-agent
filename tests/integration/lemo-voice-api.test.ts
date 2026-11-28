import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "@/app/api/lemo/voice/route";
import { LEMO_DEFAULTS } from "@/server/core/lemo";
import { createLemoVideo, issueVoiceToken } from "@/server/db/lemo-films";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
beforeAll(async () => {
  db = await withTestDb();
  (globalThis as Record<symbol, unknown>)[Symbol.for("ytstudio.pool")] = db.pool;
});
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
});

const URL_ = "http://localhost:3000/api/lemo/voice";
const headers = (secret?: string, host = "localhost:3000") => ({ host, ...(secret ? { authorization: `Bearer ${secret}` } : {}) });
const post = (secret: string | undefined, body: unknown, host?: string) => POST(new Request(URL_, { method: "POST", headers: headers(secret, host), body: JSON.stringify(body) }));
const get = (secret: string, run: string) => GET(new Request(`${URL_}?run=${run}`, { headers: headers(secret) }));
const film = async () => {
  const id = await createLemoVideo(db.pool, { topic: "t", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "v" } });
  return { id, secret: await issueVoiceToken(db.pool, id) };
};
const body = { lines: [{ id: "a", text: "Hello there." }], out: "voice" };

describe("the lemo voice endpoint", () => {
  it("needs that film's secret and an allowed host", async () => {
    const f = await film();
    expect((await post(undefined, body)).status).toBe(401);
    expect((await post(`${f.id}.${"x".repeat(43)}`, body)).status).toBe(401);
    expect((await post(f.secret, body, "evil.test")).status).toBe(403);
    expect((await db.pool.query("select 1 from stage_runs")).rowCount).toBe(0);
  });
  it("queues the lines and reports progress to that film only", async () => {
    const a = await film();
    const b = await film();
    const r = await post(a.secret, body);
    expect(r.status).toBe(202);
    const { run } = await r.json();
    expect(await (await get(a.secret, run)).json()).toEqual({ status: "running" });
    expect((await get(b.secret, run)).status).toBe(404);
  });
  it("a new session's secret replaces the old one, and a cancelled film has none", async () => {
    const f = await film();
    const next = await issueVoiceToken(db.pool, f.id);
    expect((await post(f.secret, body)).status).toBe(401);
    await db.ownerPool.query("update videos set status = 'cancelled' where id = $1", [f.id]);
    expect((await post(next, body)).status).toBe(401);
  });
  it("answers a bad request in plain words", async () => {
    const f = await film();
    const r = await post(f.secret, { lines: [{ id: "../x", text: "t" }], out: "v" });
    expect(r.status).toBe(400);
    expect((await r.json()).message).toContain("unique ids");
  });
  it("tells a You build session to get the script approved first", async () => {
    const id = await createLemoVideo(db.pool, { topic: "t", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "v", videoType: "you_build", length: "70" } });
    const r = await post(await issueVoiceToken(db.pool, id), body);
    expect([r.status, (await r.json()).message]).toEqual([400, "Approve the script in the app first."]);
    expect((await db.pool.query("select 1 from stage_runs")).rowCount).toBe(0);
  });
});
