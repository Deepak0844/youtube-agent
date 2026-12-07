import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PAGE_SIZE, parseLibraryQuery } from "@/server/core/videos-view";
import { listVideos } from "@/server/db/videos-list";
import { createVideoRow } from "@/server/db/videos";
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

const mk = (topic: string, o: Partial<{ language: "en" | "hi"; status: string }> = {}) =>
  createVideoRow(db.pool, { format: "short", kind: "mango", language: o.language ?? "en", topic }).then(async (v) => {
    if (o.status) await db.pool.query("update videos set status = $2 where id = $1", [v.id, o.status]);
    return v;
  });

describe("listVideos", () => {
  it("lists newest first and filters", async () => {
    const a = await mk("first");
    const b = await mk("second", { language: "hi", status: "waiting" });
    const c = await mk("third", { status: "done" });
    const all = await listVideos(db.pool, parseLibraryQuery({}));
    expect(all.rows.map((r) => r.id)).toEqual([c.id, b.id, a.id]);
    expect((await listVideos(db.pool, parseLibraryQuery({ language: "hi" }))).rows.map((r) => r.id)).toEqual([b.id]);
    expect((await listVideos(db.pool, parseLibraryQuery({ status: "done" }))).rows.map((r) => r.id)).toEqual([c.id]);
    expect((await listVideos(db.pool, parseLibraryQuery({ format: "long" }))).rows).toEqual([]);
    expect((await listVideos(db.pool, parseLibraryQuery({ kind: "mango" }))).rows.map((r) => r.id)).toEqual([c.id, b.id, a.id]);
  });

  it("shows an uploaded video as finished, not as needing you", async () => {
    const up = await mk("published", { status: "waiting" });
    const open = await mk("not yet", { status: "waiting" });
    await db.pool.query("insert into uploads (id, video_id, status) values ($1,$2,'uploaded')", ["0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e21", up.id]);
    const of = async (status?: string) => (await listVideos(db.pool, parseLibraryQuery(status ? { status } : {}))).rows.map((r) => [r.id, r.status]);
    expect(await of()).toEqual([[open.id, "waiting"], [up.id, "done"]]);
    expect(await of("done")).toEqual([[up.id, "done"]]);
    expect(await of("waiting")).toEqual([[open.id, "waiting"]]);
  });

  it("adds up settled spend per video and reports the latest activity", async () => {
    const v = await mk("costly");
    const other = await mk("free");
    const sr = "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e01";
    await db.pool.query("insert into stage_runs (id, video_id, name, input_hash) values ($1,$2,'script','h')", [sr, v.id]);
    const intent = (id: string, status: string, actual: number | null, idx: number) =>
      db.pool.query("insert into spend_intents (id, stage_run_id, step_index, tool_call_index, call_key, status, actual_micro_usd) values ($1,$2,0,$3,$4,$5,$6)", [id, sr, idx, `k${idx}`, status, actual]);
    await intent("0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e11", "done", 1_500_000, 0);
    await intent("0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e12", "done", 500_000, 1);
    await intent("0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e13", "pending", null, 2);
    const rows = (await listVideos(db.pool, parseLibraryQuery({}))).rows;
    expect(rows.find((r) => r.id === v.id)?.costMicroUsd).toBe(2_000_000);
    expect(rows.find((r) => r.id === other.id)?.costMicroUsd).toBe(0);
    expect(rows.find((r) => r.id === v.id)!.lastActivity.getTime()).toBeGreaterThanOrEqual(v.updatedAt.getTime());
  });

  it("pages by 25 without gaps or repeats", async () => {
    const ids: string[] = [];
    for (let i = 0; i < PAGE_SIZE + 3; i++) ids.push((await mk(`v${i}`)).id);
    const p1 = await listVideos(db.pool, parseLibraryQuery({}));
    const p2 = await listVideos(db.pool, parseLibraryQuery({ page: "2" }));
    expect(p1.rows).toHaveLength(PAGE_SIZE);
    expect(p1.hasNext).toBe(true);
    expect(p2.rows).toHaveLength(3);
    expect(p2.hasNext).toBe(false);
    expect([...p1.rows, ...p2.rows].map((r) => r.id)).toEqual([...ids].reverse());
    expect(p1.total).toBe(PAGE_SIZE + 3);
    expect(p2.total).toBe(PAGE_SIZE + 3);
  });
  it("takes a page size and offset from the URL (50 per page)", async () => {
    for (let i = 0; i < 30; i++) await mk(`w${i}`);
    const p = await listVideos(db.pool, parseLibraryQuery({}), { limit: 50, offset: 0 });
    expect(p.rows).toHaveLength(30);
    expect(p.total).toBe(30);
    expect(p.hasNext).toBe(false);
    expect((await listVideos(db.pool, parseLibraryQuery({ format: "long" }), { limit: 50, offset: 0 })).total).toBe(0);
  });
});
