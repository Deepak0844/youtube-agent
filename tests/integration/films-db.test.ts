import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createFilm, loadFilm, raiseFilmLimit, recordLiveSpend, saveFilmState } from "@/server/db/films";
import { getSetting, setSetting } from "@/server/db/settings";
import { createVideoRow } from "@/server/db/videos";
import { loadInrRate } from "@/server/db/system-settings";
import { claimStage, insertQueuedStage } from "@/server/db/stages";
import type { FilmBrief } from "@/server/mango/prompts";
import { withTestDb, type TestDb } from "../support/db";

// A Mango film's own row: its progress and its money. The money must never be lost or doubled.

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

const brief: FilmBrief = { topic: "How a microwave heats food", size: "1080x1920", seconds: [30, 60], lang: "en" };
const REQ = "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91";
const REQ2 = "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e92";
const OWNER = { kind: "session" as const, sessionId: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e93" };
const video = async () => (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: brief.topic })).id;
const film = async () => {
  const v = await video();
  await createFilm(db.pool, v, brief, 400, REQ);
  return v;
};
const claimFor = async (videoId: string) => {
  const id = await insertQueuedStage(db.pool, { videoId, name: "draft", inputHash: "h" });
  return (await claimStage(db.pool, { id, inputHash: "h", workerId: "w1", ttlMs: 60_000 }))!;
};

describe("film rows", () => {
  it("starts with an empty film state, the brief, the limit and no money used", async () => {
    const v = await film();
    const f = (await loadFilm(db.pool, v))!;
    expect(f).toMatchObject({ videoId: v, brief, limitInr: 400, liveUsd: 0, requestId: REQ });
    expect(f.state).toMatchObject({ done: [], gate: null, spentUsd: 0, reviewFrames: false });
  });

  it("is null for a video with no film row", async () => {
    expect(await loadFilm(db.pool, await video())).toBeNull();
  });

  it("refuses a second film for a video, and a second use of a request id", async () => {
    const v = await film();
    await expect(createFilm(db.pool, v, brief, 400, REQ2)).rejects.toThrow(/duplicate key/);
    await expect(createFilm(db.pool, await video(), brief, 400, REQ)).rejects.toThrow(/duplicate key/);
  });

  it("saves the state only for the worker that holds the stage, and then live spend equals the saved total", async () => {
    const v = await film();
    const claim = await claimFor(v);
    await recordLiveSpend(db.pool, v, 2.5);
    const state = { ...(await loadFilm(db.pool, v))!.state, spentUsd: 1.5 };
    await expect(saveFilmState(db.pool, { ...claim, fence: claim.fence - 1 }, v, state)).rejects.toThrow(/lease/i);
    await expect(saveFilmState(db.pool, { ...claim, workerId: "other" }, v, state)).rejects.toThrow(/lease/i);
    expect((await loadFilm(db.pool, v))!.liveUsd).toBe(2.5);
    await saveFilmState(db.pool, claim, v, state);
    expect(await loadFilm(db.pool, v)).toMatchObject({ liveUsd: 1.5, state: { spentUsd: 1.5 } });
  });

  it("refuses a claim on another video's stage", async () => {
    const v = await film();
    const claim = await claimFor(await video());
    await expect(saveFilmState(db.pool, claim, v, (await loadFilm(db.pool, v))!.state)).rejects.toThrow(/lease/i);
  });

  it("live spend only rises during a run", async () => {
    const v = await film();
    await recordLiveSpend(db.pool, v, 2);
    await recordLiveSpend(db.pool, v, 1);
    expect((await loadFilm(db.pool, v))!.liveUsd).toBe(2);
    await expect(recordLiveSpend(db.pool, v, Number.NaN)).rejects.toThrow();
  });
});

describe("raising a film's limit", () => {
  const audits = async () => (await db.pool.query("select detail from audit_log where event = 'film.limit_raised'")).rows;

  it("adds once even when two clicks saw the same limit, and records it", async () => {
    const v = await film();
    const both = await Promise.all([raiseFilmLimit(db.pool, v, 400, 100, OWNER), raiseFilmLimit(db.pool, v, 400, 100, OWNER)]);
    expect(both.map((r) => r.ok).sort()).toEqual([false, true]);
    expect((await loadFilm(db.pool, v))!.limitInr).toBe(500);
    expect(await audits()).toHaveLength(1);
    expect(await audits()).toMatchObject([{ detail: { videoId: v, from: 400, to: 500 } }]);
  });

  it("adds on top of what is used when the last reply went over the limit", async () => {
    const v = await film();
    await recordLiveSpend(db.pool, v, 503 / (await loadInrRate(db.pool)));
    expect(await raiseFilmLimit(db.pool, v, 400, 100, OWNER)).toEqual({ ok: true, message: "This film may now use up to about ₹603." });
    expect((await loadFilm(db.pool, v))!.limitInr).toBe(603);
    expect(await audits()).toMatchObject([{ detail: { from: 400, to: 603 } }]);
  });

  it("also makes room to reopen the film's saved chat", async () => {
    const v = await film();
    const rate = await loadInrRate(db.pool);
    await recordLiveSpend(db.pool, v, 505 / rate);
    await db.pool.query("update films set state = jsonb_set(state, '{reloadUsd}', to_jsonb($2::numeric)) where video_id = $1", [v, 130 / rate]);
    await raiseFilmLimit(db.pool, v, 400, 100, OWNER);
    expect((await loadFilm(db.pool, v))!.limitInr).toBeGreaterThanOrEqual(735);
    expect((await loadFilm(db.pool, v))!.limitInr).toBeLessThanOrEqual(736);
  });

  it("refuses anyone but the signed-in owner", async () => {
    const v = await film();
    for (const who of [{ kind: "token", sessionId: OWNER.sessionId }, { kind: "system" }, null]) {
      expect((await raiseFilmLimit(db.pool, v, 400, 100, who as never)).ok).toBe(false);
    }
    expect((await loadFilm(db.pool, v))!.limitInr).toBe(400);
    expect(await audits()).toHaveLength(0);
  });

  it("refuses a step that is not a positive whole number, and going past 5000", async () => {
    const v = await film();
    for (const add of [0, -100, 1.5, 4601]) expect((await raiseFilmLimit(db.pool, v, 400, add, OWNER)).ok).toBe(false);
    expect((await loadFilm(db.pool, v))!.limitInr).toBe(400);
  });
});

describe("the default film limit setting", () => {
  it("is 500, stays between 50 and 5000, and only a session may change it", async () => {
    expect(await getSetting(db.pool, "film.stop_inr")).toBe(500);
    await expect(setSetting(db.pool, "film.stop_inr", 49, { actor: "session" })).rejects.toThrow();
    await expect(setSetting(db.pool, "film.stop_inr", 5001, { actor: "session" })).rejects.toThrow();
    await expect(setSetting(db.pool, "film.stop_inr", 500, { actor: "token" })).rejects.toThrow(/session/);
    await setSetting(db.pool, "film.stop_inr", 500, { actor: "session" });
    expect(await getSetting(db.pool, "film.stop_inr")).toBe(500);
  });
});
