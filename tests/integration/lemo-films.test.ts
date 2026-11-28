import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LEMO_DEFAULTS } from "@/server/core/lemo";
import { createLemoVideo, getLemoFilm } from "@/server/db/lemo-films";
import { createVideoRow } from "@/server/db/videos";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
beforeAll(async () => {
  db = await withTestDb();
});
afterAll(async () => {
  await db?.stop();
});

const choices = { ...LEMO_DEFAULTS, style: "whiteboard", voice: "Demo Voice" };

describe("lemo films", () => {
  it("makes a Short for a tall film and a long video for a wide one", async () => {
    const tall = await createLemoVideo(db.pool, { topic: "A", notes: null, channelId: null, choices });
    const wide = await createLemoVideo(db.pool, { topic: "B", notes: null, channelId: null, choices: { ...choices, shape: "wide", language: "ta", length: "60" } });
    const rows = (await db.pool.query("select id, kind, format, language from videos")).rows;
    expect(rows.find((r) => r.id === tall)).toMatchObject({ kind: "lemo", format: "short", language: "en" });
    expect(rows.find((r) => r.id === wide)).toMatchObject({ kind: "lemo", format: "long", language: "ta" });
    expect(await getLemoFilm(db.pool, wide)).toMatchObject({ style: "whiteboard", shape: "wide", capInr: 300, voiceMicroUsd: 0, filmSha256: null, length: "60" });
  });

  it("0110 also works on a database left over from the old lemo branches", async () => {
    await db.reset();
    // What 0105-0109 left behind: extra columns and a check that refuses a lemo video without them.
    await db.ownerPool.query("alter table videos add column lemo_style text");
    await db.ownerPool.query("alter table videos add constraint videos_lemo_check check (case when kind = 'lemo' then lemo_style is not null else lemo_style is null end)");
    await createVideoRow(db.pool, { format: "short", kind: "tsx", language: "en", topic: "old" });
    await db.ownerPool.query(await readFile("src/server/db/migrations/0110_lemo_tab.sql", "utf8")); // idempotent, and clears the leftover check
    await expect(createLemoVideo(db.pool, { topic: "C", notes: null, channelId: null, choices })).resolves.toBeTruthy();
  });
});
