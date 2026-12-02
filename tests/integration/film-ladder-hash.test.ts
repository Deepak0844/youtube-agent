import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createFilm } from "@/server/db/films";
import { advanceVideo } from "@/server/db/pipeline";
import { createVideoRow } from "@/server/db/videos";
import type { FilmBrief } from "@/server/mango/prompts";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
beforeAll(async () => {
  db = await withTestDb();
}, 120_000);
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
});

const base: FilmBrief = { topic: "How a lock works", size: "1080x1920", seconds: [60, 90], lang: "en" };
const draftHash = async (brief: FilmBrief): Promise<string> => {
  const id = (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: brief.topic })).id;
  await createFilm(db.pool, id, brief, 400, crypto.randomUUID());
  await advanceVideo(db.pool, { enqueue: async (v) => `job.${v}` }, id);
  return (await db.pool.query<{ input_hash: string }>("select input_hash from stage_runs where video_id = $1 and name = 'draft'", [id])).rows[0]!.input_hash;
};

describe("the draft's input hash and the ladder shape", () => {
  it("changes when the hook changes, and stays put for a film with no shape", async () => {
    const plain = await draftHash(base);
    const a = await draftHash({ ...base, shape: "ladder", niche: "objects", hook: { text: "If you lock a door with a stick, you have a lock.", formula: "invention-ladder" } });
    const b = await draftHash({ ...base, shape: "ladder", niche: "objects", hook: { text: "If you wedge a door shut, you have a lock.", formula: "invention-ladder" } });
    expect(new Set([plain, a, b]).size).toBe(3);
    expect(await draftHash(base)).toBe(plain);
  });

  it("a kids story hashes differently from an explainer and from a ladder", async () => {
    const plain = await draftHash(base);
    const ladder = await draftHash({ ...base, shape: "ladder" });
    const story = await draftHash({ ...base, seconds: [15, 30], shape: "story" });
    expect(new Set([plain, ladder, story]).size).toBe(3);
  });

  it("a story theme changes the draft's hash and a story with no theme is unchanged", async () => {
    const story = { ...base, seconds: [15, 30] as [number, number], shape: "story" as const };
    const none = await draftHash(story);
    const kind = await draftHash({ ...story, theme: "kindness" });
    const honest = await draftHash({ ...story, theme: "honesty" });
    expect(new Set([none, kind, honest]).size).toBe(3);
    expect(await draftHash(story)).toBe(none);
  });
});
