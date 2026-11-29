import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LEMO_DEFAULTS } from "@/server/core/lemo";
import { createLemoVideo, getLemoFilm } from "@/server/db/lemo-films";
import { lemoSessionView, startLemoSession } from "@/server/db/lemo-session";
import { createVideoRow } from "@/server/db/videos";
import type { LemoHelper } from "@/server/providers/lemo-helper";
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

  it("a You build film gets the 500 rupee limit, a normal one keeps 300", async () => {
    const you = await createLemoVideo(db.pool, { topic: "Y", notes: null, channelId: null, choices: { ...choices, videoType: "you_build", length: "70" } });
    const normal = await createLemoVideo(db.pool, { topic: "N", notes: null, channelId: null, choices });
    expect(await getLemoFilm(db.pool, you)).toMatchObject({ videoType: "you_build", capInr: 500, length: "70" });
    expect(await getLemoFilm(db.pool, normal)).toMatchObject({ videoType: "normal", capInr: 300 });
  });

  it("0113 can run twice, refuses unknown types and lengths, and an older film is normal", async () => {
    const id = await createLemoVideo(db.pool, { topic: "old", notes: null, channelId: null, choices });
    await db.ownerPool.query(await readFile("src/server/db/migrations/0113_you_build.sql", "utf8"));
    expect((await db.pool.query("select video_type from lemo_films where video_id = $1", [id])).rows[0]).toEqual({ video_type: "normal" });
    await expect(db.pool.query("update lemo_films set video_type = 'cartoon' where video_id = $1", [id])).rejects.toThrow(/video_type/);
    await expect(db.pool.query("update lemo_films set max_seconds = 75 where video_id = $1", [id])).rejects.toThrow(/max_seconds/);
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

describe("resuming when the cost is unknown", () => {
  it("is refused with the reason: unknown is never counted as zero", async () => {
    const id = await createLemoVideo(db.pool, { topic: "t", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "v" } });
    let started = 0;
    const helper = (state: object) => ({ state: async () => ({ sessionId: "s", ...state }), start: async () => (started++, { ok: true }) }) as unknown as LemoHelper;
    const resume = (state: object) => startLemoSession(db.pool, helper(state), id, { resume: true, appUrl: "http://app" });
    expect(await resume({ status: "stopped", costUsd: null, unknownModel: "claude-new-9" })).toEqual({ ok: false, message: "This film cannot be resumed: the app has no price for claude-new-9, so its rupee limit cannot be checked." });
    expect(await resume({ status: "stopped", costUsd: null })).toEqual({ ok: false, message: "This film cannot be resumed: its cost is unknown, so its rupee limit cannot be checked." });
    expect(started).toBe(0);
  });
});

describe("over the rupee limit", () => {
  it("is told to the screen whatever the helper calls the stop, so the extra money can be offered after a restart", async () => {
    const id = await createLemoVideo(db.pool, { topic: "t", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "v" } });
    const over = async (state: object | null) => (await lemoSessionView(db.pool, { state: async () => state, health: async () => null } as unknown as LemoHelper, id))!.overLimit;
    expect(await over({ status: "stopped", sessionId: "s", costUsd: 6.24 })).toBe(true); // ₹300 film, about ₹600 spent
    expect(await over({ status: "stopped", sessionId: "s", costUsd: 1 })).toBe(false);
    expect(await over({ status: "stopped", sessionId: "s", costUsd: null })).toBe(false);
    expect(await over({ status: "none", sessionId: null, costUsd: 0 })).toBe(false);
    expect(await over(null)).toBe(false);
    // voice spend counts against the same limit
    await db.pool.query("update lemo_films set voice_micro_usd = 3000000 where video_id = $1", [id]);
    expect(await over({ status: "stopped", sessionId: "s", costUsd: 1 })).toBe(true);
  });
});
