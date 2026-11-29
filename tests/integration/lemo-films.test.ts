import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LEMO_DEFAULTS } from "@/server/core/lemo";
import { createLemoVideo, getLemoFilm } from "@/server/db/lemo-films";
import { lemoSessionView, startLemoSession } from "@/server/db/lemo-session";
import { createVideoRow } from "@/server/db/videos";
import { loadInrRate } from "@/server/db/system-settings";
import type { LemoHelper } from "@/server/providers/lemo-helper";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
let films: string;
beforeAll(() => {
  films = realpathSync(mkdtempSync(path.join(tmpdir(), "lemo-films-more-")));
  mkdirSync(path.join(films, ".lemo-opuscar", "styles", "whiteboard"), { recursive: true });
  writeFileSync(path.join(films, ".lemo-opuscar", "styles", "whiteboard", "style.json"), JSON.stringify({ slug: "whiteboard", en: "Whiteboard" }));
});
afterAll(() => rmSync(films, { recursive: true, force: true }));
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
    const forget = () => db.pool.query("update lemo_films set session_id = null, session_usd_micro = 0 where video_id = $1", [id]); // each case on its own
    const over = async (state: object | null) => (await forget(), await lemoSessionView(db.pool, { state: async () => state, health: async () => null } as unknown as LemoHelper, id))!.overLimit;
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

describe("allowing another ₹300", () => {
  const cap = async (id: string) => (await getLemoFilm(db.pool, id))!.capInr;
  async function overLimit(spentUsd: number, start: () => Promise<{ ok: boolean; message?: string; busyWith?: string }>, asked: () => Promise<void> = async () => {}) {
    process.env.LEMO_FILMS_ROOT = films;
    const id = await createLemoVideo(db.pool, { topic: "t", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "v" } });
    const given: number[] = [];
    const helper = { state: async () => (await asked(), { status: "stopped", sessionId: "s", costUsd: spentUsd }), start: async (r: { capUsd: number }) => (given.push(r.capUsd), start()) } as unknown as LemoHelper;
    const press = () => startLemoSession(db.pool, helper, id, { resume: true, more: true, appUrl: "http://app" });
    return { id, given, press, rate: await loadInrRate(db.pool) };
  }
  it("raises the limit once the session has started", async () => {
    const o = await overLimit(3.5, async () => ({ ok: true }));
    expect((await o.press()).ok).toBe(true);
    expect(await cap(o.id)).toBe(600);
    expect(o.given[0]).toBeCloseTo(600 / o.rate);
  });
  it("leaves the limit alone when the session cannot start, however often it is pressed", async () => {
    const o = await overLimit(3.5, async () => ({ ok: false, busyWith: "x", message: "Another lemo film is running." }));
    await o.press();
    await o.press();
    expect(await cap(o.id)).toBe(300);
    expect(o.given).toHaveLength(2);
    expect(o.given[1]).toBeCloseTo(600 / o.rate);
  });
  it("two presses at the same moment add ₹300 once", async () => {
    // The helper is asked after the limit is read: holding both there makes both presses see the same ₹300. Without it a late second press reads ₹600,
    // which the real helper then refuses (its session is running) but this stand-in would not.
    let waiting = 0;
    let release = () => {};
    const both = new Promise<void>((r) => (release = r));
    const o = await overLimit(3.5, async () => ({ ok: true }), () => (++waiting === 2 && release(), both));
    await Promise.all([o.press(), o.press()]);
    expect(await cap(o.id)).toBe(600);
  });
  it("a film more than ₹300 over gets ₹300 beyond what it has spent, so it is never stuck", async () => {
    const o = await overLimit(10, async () => ({ ok: true }));
    expect((await o.press()).ok).toBe(true);
    expect(await cap(o.id)).toBe(Math.ceil(10 * o.rate) + 300);
  });
});

describe("the session's spend is kept by the app", () => {
  const make = () => createLemoVideo(db.pool, { topic: "t", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "v" } });
  const helperSaying = (state: () => object, started: string[] = []) => ({ state: async () => state(), health: async () => null, start: async () => (started.push("start"), { ok: true }) }) as unknown as LemoHelper;
  const stored = async (id: string) => (await db.pool.query<{ session_id: string | null; session_usd_micro: string }>("select session_id, session_usd_micro from lemo_films where video_id = $1", [id])).rows[0];

  it("remembers the session and the highest cost it has seen", async () => {
    const id = await make();
    let cost = 1.5;
    const helper = helperSaying(() => ({ status: "stopped", sessionId: "s1", costUsd: cost }));
    await lemoSessionView(db.pool, helper, id);
    cost = 0.2;
    const view = await lemoSessionView(db.pool, helper, id);
    expect(await stored(id)).toEqual({ session_id: "s1", session_usd_micro: "1500000" });
    expect(view!.spentInr).toBeCloseTo(1.5 * (await loadInrRate(db.pool)));
  });

  it("remembers a new session as soon as it starts", async () => {
    process.env.LEMO_FILMS_ROOT = films;
    const id = await make();
    const started: string[] = [];
    const helper = helperSaying(() => (started.length ? { status: "running", sessionId: "s-new", costUsd: 0 } : { status: "none", sessionId: null, costUsd: 0 }), started);
    expect((await startLemoSession(db.pool, helper, id, { resume: false, appUrl: "http://app" })).ok).toBe(true);
    expect((await stored(id))!.session_id).toBe("s-new");
  });

  it("never starts over, and never resumes, when the record of the spend is gone or has shrunk", async () => {
    process.env.LEMO_FILMS_ROOT = films;
    const id = await make();
    await db.pool.query("update lemo_films set session_id = 's1', session_usd_micro = 2000000 where video_id = $1", [id]);
    const started: string[] = [];
    const gone = helperSaying(() => ({ status: "none", sessionId: null, costUsd: 0 }), started);
    expect(await startLemoSession(db.pool, gone, id, { resume: false, appUrl: "http://app" })).toEqual({ ok: false, message: "This film already had a session, but its record is gone, so its rupee limit cannot be checked." });
    const shrunk = helperSaying(() => ({ status: "stopped", sessionId: "s2", costUsd: 0.1 }), started);
    for (const more of [false, true]) {
      expect(await startLemoSession(db.pool, shrunk, id, { resume: true, more, appUrl: "http://app" })).toMatchObject({ ok: false, message: expect.stringContaining("spending record is incomplete") });
    }
    expect(started).toEqual([]);
    expect(await getLemoFilm(db.pool, id)).toMatchObject({ capInr: 300 });
  });
});
