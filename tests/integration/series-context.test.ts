import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startFilm } from "@/server/db/film-create";
import { createSeries, dropPart, markPartFilmed, planParts } from "@/server/db/series";
import { partFilmProblem, seriesContext, type Locked } from "@/server/db/series-context";
import { createVideoRow } from "@/server/db/videos";
import type { FilmBrief } from "@/server/mango/prompts";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
beforeAll(async () => { db = await withTestDb(); });
afterAll(async () => { await db?.stop(); });
beforeEach(async () => { await db.reset(); });

const actor = { kind: "session", sessionId: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91" } as const;
async function make(o: { cap?: number | null } = {}) {
  const r = await createSeries(db.pool, actor, { title: "Salt at night", premise: "A coastal village", channelId: null, language: "ta", formats: "short", capMicroUsd: o.cap ?? null, settings: {}, genre: "horror" });
  if (!r.ok) throw new Error(r.message);
  await planParts(db.pool, r.id, [{ title: "The knock", oneLine: "A stranger" }, { title: "The name", oneLine: "" }, { title: "The sea", oneLine: "" }]);
  return r.id;
}
const ref = (seriesId: string, partNo: number, title: string, oneLine = "") => ({ seriesId, partNo: String(partNo), title, oneLine });
async function startPartOne(id: string) {
  const video = await createVideoRow(db.pool, { format: "short", kind: "mango", language: "ta", topic: "The knock", notes: null, channelId: null });
  await markPartFilmed(db.pool, id, "1", { title: "The knock", oneLine: "A stranger" }, video.id, actor.sessionId);
  return video.id;
}

describe("seriesContext", () => {
  it("places the first part, with the premise and this part in the story", async () => {
    const id = await make();
    const r = await seriesContext(db.pool, ref(id, 1, "The knock", "A stranger"));
    expect(r).toMatchObject({ ok: true, genre: "horror", locked: null, series: { id, partNo: 1, partOf: 3, last: false, role: "first" } });
    expect(r.ok && r.series.story).toContain("Series idea: A coastal village");
  });
  it("counts only parts still in the plan, and knows the last one", async () => {
    const id = await make();
    await dropPart(db.pool, id, 2);
    await db.ownerPool.query("update series set cast_saved_at = now() where id = $1", [id]);
    expect(await seriesContext(db.pool, ref(id, 3, "The sea"))).toMatchObject({ ok: true, series: { partNo: 2, partOf: 2, last: true } });
  });
  it("waits while Part 1 is being made, and lets it go once that film is over", async () => {
    const id = await make();
    const video = await startPartOne(id);
    expect(await seriesContext(db.pool, ref(id, 2, "The name"))).toEqual({ ok: false, message: "Part 1 is still being made. Approve it before starting the next part." });
    await db.ownerPool.query("update videos set status = 'failed' where id = $1", [video]);
    const r = await seriesContext(db.pool, ref(id, 2, "The name"));
    expect(r).toMatchObject({ ok: true, series: { role: "first" } });
    expect(r.ok && r.series.story).toContain("Part 1: The knock - A stranger");
  });
  it("is a later part once the cast is saved", async () => {
    const id = await make();
    await startPartOne(id);
    await db.ownerPool.query("update series set cast_saved_at = now() where id = $1", [id]);
    expect(await seriesContext(db.pool, ref(id, 2, "The name"))).toMatchObject({ ok: true, series: { role: "next" } });
  });
  it("makes only the first waiting part the one that saves the cast", async () => {
    const id = await make();
    expect(await seriesContext(db.pool, ref(id, 2, "The name"))).toEqual({ ok: false, message: "Start the earlier part first: the first film of a series saves its cast." });
  });
  it("refuses a part that is not there and a series at its cap", async () => {
    const id = await make({ cap: 0 });
    expect(await seriesContext(db.pool, ref(id, 1, "Gone"))).toMatchObject({ ok: false });
    expect(await seriesContext(db.pool, ref(id, 1, "The knock", "A stranger"))).toEqual({ ok: false, message: "This series has reached its spend cap." });
  });
});

describe("startFilm for a series part", () => {
  it("refuses a film the series does not allow, and makes nothing", async () => {
    const id = await make();
    const input = { topic: "The knock", size: "1080x1920" as const, seconds: [60, 90] as [number, number], lang: "ta" as const, style: "cartoon-world" as const, channelId: null, requestId: "0198f2a0-0000-7000-8000-000000000009" };
    const queue = { add: async () => undefined } as never;
    expect(await startFilm(db.pool, queue, actor, input, undefined, ref(id, 1, "The knock", "A stranger"))).toEqual({ ok: false, message: "A series needs a 2D look." });
    expect((await db.ownerPool.query("select count(*)::int as n from videos")).rows[0].n).toBe(0);
  });
});

describe("partFilmProblem", () => {
  const brief: FilmBrief = { topic: "T", size: "1080x1920", seconds: [90, 120], lang: "ta", style: "shadow-puppet", shape: "tale", genre: "horror" };
  const locked: Locked = { style: "shadow-puppet", size: "1080x1920", lang: "ta", shape: "tale", genre: "horror" };
  it("accepts a matching 2D tall film", () => {
    expect(partFilmProblem(brief, "horror", locked)).toBeNull();
  });
  it("refuses 3D, stop-motion, wide, another genre and changed settings", () => {
    for (const style of ["cartoon-world", "clay"] as const) expect(partFilmProblem({ ...brief, style }, "horror", null)).toBe("A series needs a 2D look.");
    expect(partFilmProblem({ ...brief, size: "1920x1080" }, "horror", null)).toContain("tall");
    expect(partFilmProblem(brief, "comedy", null)).toContain("genre");
    expect(partFilmProblem(brief, null, null)).toContain("genre");
    expect(partFilmProblem({ ...brief, style: "ink-wash" }, "horror", locked)).toBe("This series keeps Part 1's settings: the look cannot change.");
  });
});
