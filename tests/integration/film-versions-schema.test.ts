import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createFilm, loadFilm } from "@/server/db/films";
import { createVideoRow } from "@/server/db/videos";
import type { FilmBrief } from "@/server/mango/prompts";
import { withTestDb, type TestDb } from "../support/db";

// A language version is its own film row linked to its main film: one per language per main film.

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

const brief = (lang: "en" | "ta"): FilmBrief => ({ topic: "How a clock keeps time", size: "720x1280", seconds: [30, 60], lang });
const video = async (lang: "en" | "ta") => (await createVideoRow(db.pool, { format: "short", kind: "mango", language: lang, topic: "How a clock keeps time" })).id;
const seed = { lines: [], treatment: "t", facts: "f", turns: null, texts: {} };

describe("film versions", () => {
  it("keeps the other language, the link and the seed on the film row", async () => {
    const main = await video("en");
    await createFilm(db.pool, main, brief("en"), 400, randomUUID(), { also: [{ lang: "ta", channelId: null }] });
    const version = await video("ta");
    await createFilm(db.pool, version, brief("ta"), 400, randomUUID(), { sourceVideoId: main, seed });
    expect(await loadFilm(db.pool, main)).toMatchObject({ sourceVideoId: null, also: [{ lang: "ta", channelId: null }], seed: null });
    expect(await loadFilm(db.pool, version)).toMatchObject({ sourceVideoId: main, also: [], seed });
  });

  it("refuses a second version in the same language of the same film", async () => {
    const main = await video("en");
    await createFilm(db.pool, main, brief("en"), 400, randomUUID());
    await createFilm(db.pool, await video("ta"), brief("ta"), 400, randomUUID(), { sourceVideoId: main, seed });
    await expect(createFilm(db.pool, await video("ta"), brief("ta"), 400, randomUUID(), { sourceVideoId: main, seed })).rejects.toMatchObject({ code: "23505" });
  });

  it("lets films with no main film repeat a language", async () => {
    await createFilm(db.pool, await video("ta"), brief("ta"), 400, randomUUID());
    await createFilm(db.pool, await video("ta"), brief("ta"), 400, randomUUID());
  });
});
