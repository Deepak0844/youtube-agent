import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSeries, dropPart, getSeries, listSeries, markPartFilmed, movePart, partForFilm, planParts, redoPart } from "@/server/db/series";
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

const actor = { kind: "session", sessionId: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91" } as const;
const input = (o: Partial<{ title: string; capMicroUsd: number | null; formats: "short" | "long" | "mixed"; channelId: string | null }> = {}) => ({
  title: o.title ?? "Data structures", premise: "Short lessons", channelId: o.channelId ?? null, language: "hi" as const, formats: o.formats ?? ("short" as const), capMicroUsd: o.capMicroUsd ?? null, settings: { style: "flat_motion" as const },
});
const make = async (o: Parameters<typeof input>[0] = {}) => {
  const r = await createSeries(db.pool, actor, input(o));
  if (!r.ok) throw new Error(r.message);
  return r.id;
};
const episodes = [{ title: "Arrays", oneLine: "Memory layout" }, { title: "Hash maps", oneLine: "" }, { title: "Trees", oneLine: "" }];

describe("createSeries", () => {
  it("stores the series and audits it without text", async () => {
    const id = await make({ title: "Secret premise series" });
    const s = await getSeries(db.pool, id);
    expect(s).toMatchObject({ title: "Secret premise series", language: "hi", formats: "short", capMicroUsd: null, settings: { style: "flat_motion" } });
    expect(await listSeries(db.pool)).toHaveLength(1);
    const { rows } = await db.ownerPool.query("select detail from audit_log where event = 'series.created'");
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0].detail)).not.toContain("Secret");
  });
  it("refuses a channel that is not connected", async () => {
    expect(await createSeries(db.pool, actor, input({ channelId: "UCnope" }))).toMatchObject({ ok: false });
  });
});

describe("planParts", () => {
  it("numbers parts from 1, appends later ones after the highest, and counts them", async () => {
    const id = await make();
    await planParts(db.pool, id, episodes);
    await planParts(db.pool, id, [{ title: "Graphs", oneLine: "" }]);
    const s = (await getSeries(db.pool, id))!;
    expect(s.parts.map((p) => [p.partNo, p.title, p.status])).toEqual([[1, "Arrays", "planned"], [2, "Hash maps", "planned"], [3, "Trees", "planned"], [4, "Graphs", "planned"]]);
    expect(s.partsPlanned).toBe(4);
  });
  it("does not reuse the number of a dropped part", async () => {
    const id = await make();
    await planParts(db.pool, id, episodes);
    await dropPart(db.pool, id, 3);
    await planParts(db.pool, id, [{ title: "Graphs", oneLine: "" }]);
    const s = (await getSeries(db.pool, id))!;
    expect(s.parts.map((p) => [p.partNo, p.status])).toEqual([[1, "planned"], [2, "planned"], [3, "dropped"], [4, "planned"]]);
    expect(s.partsPlanned).toBe(3);
  });
});

describe("movePart and dropPart", () => {
  it("swaps a planned part with its planned neighbour; the end does nothing", async () => {
    const id = await make();
    await planParts(db.pool, id, episodes);
    expect(await movePart(db.pool, id, 2, "up")).toEqual({ ok: true });
    expect((await getSeries(db.pool, id))!.parts.map((p) => p.title)).toEqual(["Hash maps", "Arrays", "Trees"]);
    expect(await movePart(db.pool, id, 1, "up")).toMatchObject({ ok: false });
  });
  it("drops only a planned part", async () => {
    const id = await make();
    await planParts(db.pool, id, episodes);
    expect(await dropPart(db.pool, id, 2)).toEqual({ ok: true });
    expect(await dropPart(db.pool, id, 2)).toMatchObject({ ok: false });
  });
});

const text = (i: 0 | 1 | 2) => ({ title: episodes[i]!.title, oneLine: episodes[i]!.oneLine });
const video = async () => (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: "A film" })).id;
const count = async (table: "videos" | "films" | "audit_log") => (await db.ownerPool.query(`select 1 from ${table}${table === "audit_log" ? " where event = 'series.part_started'" : ""}`)).rows.length;

describe("partForFilm", () => {
  it("fills the form from the part and creates nothing", async () => {
    const id = await make();
    await planParts(db.pool, id, episodes);
    // The series is Hindi and films are English or Tamil, so the form starts as English.
    expect(await partForFilm(db.pool, id, "1")).toEqual({ topic: "Arrays", notes: 'Part 1 of 3 of the series "Data structures".\nSeries idea: Short lessons\nThis part: Memory layout', channelId: null, lang: "en", part: { title: "Arrays", oneLine: "Memory layout" }, genre: null, locked: null });
    expect(await count("videos")).toBe(0);
    expect((await getSeries(db.pool, id))!.parts[0]!.status).toBe("planned");
  });
  it("is null for a bad id or number, a dropped part and a long part", async () => {
    const id = await make();
    await planParts(db.pool, id, episodes);
    await dropPart(db.pool, id, 2);
    for (const [s, n] of [["nonsense", "1"], [id, "x"], [id, "9"], [id, "2"], [id, undefined], [undefined, "1"]] as const) expect(await partForFilm(db.pool, s, n)).toBeNull();
    const long = await make({ formats: "long" });
    await planParts(db.pool, long, episodes);
    expect(await partForFilm(db.pool, long, "1")).toBeNull();
  });
  it("is null once the series spend has reached its cap", async () => {
    const id = await make({ capMicroUsd: 1000 });
    await planParts(db.pool, id, episodes);
    const v = await video();
    await markPartFilmed(db.pool, id, "1", text(0), v, actor.sessionId);
    await db.ownerPool.query("insert into stage_runs (id, video_id, name, input_hash) values (gen_random_uuid(), $1, 'draft', 'x')", [v]);
    const sr = (await db.ownerPool.query("select id from stage_runs where video_id = $1", [v])).rows[0].id;
    await db.ownerPool.query("insert into spend_intents (id, stage_run_id, step_index, tool_call_index, call_key, status, actual_micro_usd) values (gen_random_uuid(), $1, 0, 0, 'k-series', 'done', 1500)", [sr]);
    expect(await getSeries(db.pool, id)).toMatchObject({ spentMicroUsd: 1500, cap: { state: "over" } });
    expect((await listSeries(db.pool))[0]).toMatchObject({ spentMicroUsd: 1500 });
    expect(await partForFilm(db.pool, id, "2")).toBeNull();
  });
});

describe("redoPart", () => {
  it("puts a started part back in the plan, keeps the old video in the series, and refuses while it is being made", async () => {
    const id = await make();
    await planParts(db.pool, id, episodes);
    const v = await video();
    await markPartFilmed(db.pool, id, "1", episodes[0]!, v, actor.sessionId);
    await db.ownerPool.query("update videos set status = 'active' where id = $1", [v]);
    expect(await redoPart(db.pool, id, 1, actor.sessionId)).toMatchObject({ ok: false });
    await db.ownerPool.query("update videos set status = 'waiting' where id = $1", [v]);
    expect(await redoPart(db.pool, id, 1, actor.sessionId)).toEqual({ ok: true });
    expect((await getSeries(db.pool, id))!.parts[0]).toMatchObject({ status: "planned", videoId: null });
    expect((await db.pool.query("select series_id from videos where id = $1", [v])).rows[0].series_id).toBe(id);
    expect(await redoPart(db.pool, id, 1, actor.sessionId)).toMatchObject({ ok: false });
  });
});

describe("markPartFilmed", () => {
  it("links the part and the video once, audited without text; a started part cannot move or drop", async () => {
    const id = await make();
    await planParts(db.pool, id, episodes);
    const first = await video();
    await markPartFilmed(db.pool, id, "2", text(1), first, actor.sessionId);
    await markPartFilmed(db.pool, id, "2", text(1), await video(), actor.sessionId);
    expect((await getSeries(db.pool, id))!.parts[1]).toMatchObject({ status: "started", videoId: first });
    expect((await db.ownerPool.query("select series_id, part_no from videos where id = $1", [first])).rows[0]).toEqual({ series_id: id, part_no: 2 });
    expect((await db.ownerPool.query("select 1 from videos where series_id = $1", [id])).rows).toHaveLength(1);
    expect(await count("audit_log")).toBe(1);
    expect(await dropPart(db.pool, id, 2)).toMatchObject({ ok: false });
    expect(await movePart(db.pool, id, 2, "down")).toMatchObject({ ok: false });
    expect(await count("films")).toBe(0);
  });
  // The form was opened for a part, then the plan was reordered before it was sent.
  it("marks the part the form was opened for, even after it has moved to another number", async () => {
    const id = await make();
    await planParts(db.pool, id, episodes);
    await movePart(db.pool, id, 2, "up");
    await markPartFilmed(db.pool, id, "2", text(1), await video(), actor.sessionId);
    expect((await getSeries(db.pool, id))!.parts.map((p) => [p.partNo, p.title, p.status])).toEqual([[1, "Hash maps", "started"], [2, "Arrays", "planned"], [3, "Trees", "planned"]]);
    expect((await db.ownerPool.query("select detail from audit_log where event = 'series.part_started'")).rows[0].detail).toMatchObject({ partNo: 1 });
  });
  it("of two parts with the same words, marks the one at the form's number", async () => {
    const id = await make();
    await planParts(db.pool, id, [{ title: "Recap", oneLine: "" }, { title: "Recap", oneLine: "" }]);
    await markPartFilmed(db.pool, id, "2", { title: "Recap", oneLine: "" }, await video(), actor.sessionId);
    expect((await getSeries(db.pool, id))!.parts.map((p) => p.status)).toEqual(["planned", "started"]);
  });
  it("marks nothing when the form's part is gone", async () => {
    const id = await make();
    await planParts(db.pool, id, episodes);
    await dropPart(db.pool, id, 2);
    await markPartFilmed(db.pool, id, "2", text(1), await video(), actor.sessionId);
    await markPartFilmed(db.pool, id, "3", { title: null, oneLine: null }, await video(), actor.sessionId);
    expect((await getSeries(db.pool, id))!.parts.filter((p) => p.status === "started")).toEqual([]);
    expect(await count("audit_log")).toBe(0);
  });
  it("does nothing for a bad series id or part number", async () => {
    const v = await video();
    await markPartFilmed(db.pool, "nonsense", "1", text(0), v, actor.sessionId);
    await markPartFilmed(db.pool, await make(), "x", text(0), v, actor.sessionId);
    expect(await count("audit_log")).toBe(0);
  });
});
