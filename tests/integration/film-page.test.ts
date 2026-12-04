import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { raiseFilmLimit } from "@/server/db/films";
import { advanceVideo } from "@/server/db/pipeline";
import { approvalReaders } from "@/server/db/approval-readers";
import { approveGate, liveGateHash } from "@/server/db/approvals";
import { claimStage, failStage, getStage, writeProgress } from "@/server/db/stages";
import { loadVideoPage } from "@/server/db/video-page";
import { withTestDb, type TestDb } from "../support/db";
import { filmAtPlanGate, filmMade } from "../support/film";

// The video page of a film: its own step names, money, time left and the Allow more button.

let db: TestDb;
beforeAll(async () => {
  vi.stubEnv("VAULT_MASTER_KEY", randomBytes(32).toString("base64")); // links are signed with a key the vault protects
  db = await withTestDb();
}, 120_000);
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
});

const owner = async () => {
  const id = crypto.randomUUID();
  await db.pool.query("insert into sessions (id, token_hash, expires_at, absolute_expires_at) values ($1, $2, clock_timestamp() + interval '1 hour', clock_timestamp() + interval '7 days')", [id, `t-${id}`]);
  return { kind: "session" as const, sessionId: id };
};
async function renderRunning(videoId: string) {
  const live = (await liveGateHash(db.pool, videoId, "script"))!;
  await approveGate(db.pool, { videoId, gate: "script", seenHash: live.hash, actor: await owner() });
  await advanceVideo(db.pool, { enqueue: async (id) => id }, videoId, approvalReaders);
  const run = (await db.pool.query<{ id: string }>("select id from stage_runs where video_id = $1 and name = 'render'", [videoId])).rows[0]!;
  const row = (await getStage(db.pool, run.id))!;
  return (await claimStage(db.pool, { id: run.id, inputHash: row.inputHash, workerId: "w", ttlMs: 60_000 }))!;
}

describe("a film's video page", () => {
  it("names the film's steps and shows the money while it waits, with no time estimate and no Allow more", async () => {
    const f = await filmAtPlanGate(db.pool, { spentUsd: 0.5 });
    const p = (await loadVideoPage(db.pool, f.videoId))!;
    expect(p.stages.map((s) => s.label)).toEqual(["Research and plan", "Make the film", "Check"]);
    expect(p.film).toMatchObject({ limitInr: 400, usedInr: 48, money: "₹48 of ₹400 (list price; your subscription, nothing is billed)", allowMore: false, running: null });
  });

  it("while it is made: a time left in IST", async () => {
    const f = await filmAtPlanGate(db.pool);
    await renderRunning(f.videoId);
    const p = (await loadVideoPage(db.pool, f.videoId))!;
    expect(p.film!.running).toMatchObject({ label: "Make the film", eta: expect.stringMatching(/^about \d+ min left, ready around .* IST$/) });
    expect(p.stages.find((s) => s.stage === "render")!.timeLeft).toBeNull();
  });

  it("while it is made: what is happening now, and when that was last heard, in IST", async () => {
    const f = await filmAtPlanGate(db.pool);
    const claim = await renderRunning(f.videoId);
    await writeProgress(db.pool, claim, 24, "The AI is working: about 60,000 characters written so far");
    const p = (await loadVideoPage(db.pool, f.videoId))!;
    expect(p.film!.running).toMatchObject({ percent: 24, note: "The AI is working: about 60,000 characters written so far", heard: expect.stringMatching(/IST/) });
  });

  it("offers Allow ₹100 more only on a film its limit stopped, and no longer after the limit is raised", async () => {
    const f = await filmAtPlanGate(db.pool, { spentUsd: 4.4 });
    const claim = await renderRunning(f.videoId);
    await failStage(db.pool, claim, "Stopped: this film reached about ₹418, over its ₹400 limit.");
    expect((await loadVideoPage(db.pool, f.videoId))!.film!.allowMore).toBe(true);
    await db.pool.query("insert into engine_runs (video_id, stage_run_id, kind, status, ended_at) values ($1, $2, 'film', 'killed', clock_timestamp() - interval '2 hours')", [f.videoId, claim.stageRunId]);
    expect((await loadVideoPage(db.pool, f.videoId))!.film!.memory).toMatch(/one-hour memory of this film ended/);
    await raiseFilmLimit(db.pool, f.videoId, 400, 100, await owner());
    const p = (await loadVideoPage(db.pool, f.videoId))!;
    expect(p.film).toMatchObject({ limitInr: 518, nextLimitInr: 618, allowMore: false }); // ₹100 above the ₹418 already used
    expect(p.runStatus.render).toBe("failed"); // raising the limit does not run the step: Run again stays its own click
  });

  it("a made film offers its captions and credits as signed links, and none before it is made", async () => {
    const f = await filmAtPlanGate(db.pool);
    expect((await loadVideoPage(db.pool, f.videoId))!.film!.downloads).toEqual([]);
    await filmMade(db.pool, f.videoId);
    const links = (await loadVideoPage(db.pool, f.videoId))!.film!.downloads;
    expect(links.map((l) => l.label)).toEqual(["Captions (subtitles.srt)", "Credits (CREDITS.txt)"]);
    for (const [i, name] of ["subtitles.srt", "CREDITS.txt"].entries()) expect(links[i]!.href).toMatch(new RegExp(`^/api/media/videos/${f.videoId}/${name.replace(".", "\\.")}\\?e=\\d+&s=`));
  });

  it("a made film lists its new objects with their picture, and says which are kept; a bad stored name is left out", async () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "fpage-")));
    vi.stubEnv("STORAGE_ROOT", root);
    try {
      const f = await filmAtPlanGate(db.pool);
      await filmMade(db.pool, f.videoId, { objects: ["crane", "../x", 7, "roller"] });
      mkdirSync(path.join(root, "assets", "library3d"), { recursive: true });
      writeFileSync(path.join(root, "assets", "library3d", "catalog.json"), JSON.stringify([{ name: "roller", info: { size: [1, 1, 1], colours: [], wheels: false, swing: null }, videoId: f.videoId, at: "2026-12-04T00:00:00.000Z" }]));
      const { objects } = (await loadVideoPage(db.pool, f.videoId))!.film!;
      expect(objects.map((o) => [o.name, o.kept])).toEqual([["crane", false], ["roller", true]]);
      expect(objects[0]!.src).toMatch(new RegExp(`^/api/media/videos/${f.videoId}/object-crane\\.jpg\\?e=\\d+&s=`));
    } finally {
      vi.unstubAllEnvs();
      vi.stubEnv("VAULT_MASTER_KEY", randomBytes(32).toString("base64"));
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("another kind of video has no film panel", async () => {
    const f = await filmAtPlanGate(db.pool);
    await db.pool.query("delete from films where video_id = $1", [f.videoId]);
    expect((await loadVideoPage(db.pool, f.videoId))!.film).toBeNull();
  });
});
