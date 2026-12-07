import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createFilm } from "@/server/db/films";
import { createSeries, getSeries } from "@/server/db/series";
import { forgetCast, prepareCast, saveCast, type PreparedCast } from "@/server/db/series-cast";
import { createVideoRow } from "@/server/db/videos";
import { castDir } from "@/server/mango/cast";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
let root: string;
beforeAll(async () => { db = await withTestDb(); });
afterAll(async () => { await db?.stop(); });
beforeEach(async () => { await db.reset(); root = await mkdtemp(path.join(tmpdir(), "series-cast-")); });

async function partOne(seriesId: string, files: Record<string, string>) {
  const video = await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: "T", notes: null, channelId: null });
  await createFilm(db.pool, video.id, { topic: "T", size: "1080x1920", seconds: [60, 90], lang: "en", style: "whiteboard", series: { id: seriesId, partNo: 1, partOf: 2, last: false, role: "first", story: "" } }, 400, crypto.randomUUID());
  const dir = path.join(root, "videos", video.id, "mango", "cast");
  await mkdir(dir, { recursive: true });
  for (const [f, text] of Object.entries(files)) await writeFile(path.join(dir, f), text);
  return video.id;
}
async function save(c: PreparedCast) {
  const client = await db.pool.connect();
  try { await saveCast(client, c); } finally { client.release(); }
}
async function series() {
  const r = await createSeries(db.pool, { kind: "session", sessionId: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91" }, { title: "Salt", premise: "", channelId: null, language: "en", formats: "short", capMicroUsd: null, settings: {} });
  if (!r.ok) throw new Error(r.message);
  return r.id;
}

describe("saving a series cast", () => {
  it("copies the cast and locks Part 1's settings, once", async () => {
    const id = await series();
    const first = await partOne(id, { "CAST.md": "one", "a.js": "" });
    const second = await partOne(id, { "CAST.md": "two", "a.js": "" });
    const late = await prepareCast(db.pool, root, second);
    await save(await prepareCast(db.pool, root, first));
    await save(late);
    expect(await prepareCast(db.pool, root, second)).toBeNull();
    expect(await readFile(path.join(castDir(root, id), "CAST.md"), "utf8")).toBe("one");
    expect(await getSeries(db.pool, id)).toMatchObject({ castSaved: true, castProblem: null });
    expect((await db.pool.query("select locked from series where id = $1", [id])).rows[0].locked).toEqual({ style: "whiteboard", size: "1080x1920", lang: "en" });
    await rm(root, { recursive: true, force: true });
  });
  it("forgets a saved cast when the owner asks", async () => {
    const id = await series();
    await save(await prepareCast(db.pool, root, await partOne(id, { "CAST.md": "one", "a.js": "" })));
    await forgetCast(db.pool, root, id, "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91");
    expect(await getSeries(db.pool, id)).toMatchObject({ castSaved: false, castProblem: null });
    await expect(readFile(path.join(castDir(root, id), "CAST.md"))).rejects.toThrow();
  });
  it("does not fail the approval when the files cannot be moved", async () => {
    const id = await series();
    const c = await prepareCast(db.pool, root, await partOne(id, { "CAST.md": "one", "a.js": "" }));
    await rm(c!.staged!, { recursive: true, force: true });
    await save(c);
    expect(await getSeries(db.pool, id)).toMatchObject({ castSaved: false, castProblem: "The cast files could not be saved." });
  });
  it("records why a broken cast was not saved", async () => {
    const id = await series();
    await save(await prepareCast(db.pool, root, await partOne(id, { "a.js": "" })));
    expect(await getSeries(db.pool, id)).toMatchObject({ castSaved: false, castProblem: "film/cast/CAST.md is missing." });
  });
});
