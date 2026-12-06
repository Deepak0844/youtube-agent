import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { createStageContext } from "@/server/core/stage-handler";
import { createFilm, loadFilm, saveFilmState } from "@/server/db/films";
import { createPgPaidCallPorts } from "@/server/db/paid-call-adapter";
import { claimStage, insertQueuedStage } from "@/server/db/stages";
import { createVideoRow } from "@/server/db/videos";
import { filmDeps, type FilmWiringArgs } from "@/server/mango/deps";
import type { FilmBrief } from "@/server/mango/prompts";
import type { AiRequest } from "@/server/mango/steps";
import type { StageDeps } from "@/worker/stages/deps";
import { withTestDb, type TestDb } from "../../support/db";

// The app's side of a film's AI runs: the rupee stop at this film's limit, and money saved while a run goes, so a crash
// loses nothing. Real database and engine runner; the stand-in Claude replays a stream captured from the real CLI.

const FAKE = path.resolve("tests/fixtures/fake-claude.mjs");
const CAPTURED = path.resolve("tests/fixtures/claude-partial-stream.jsonl"); // one reply, about $0.518
const brief: FilmBrief = { topic: "How a microwave heats food", size: "1080x1920", seconds: [30, 60], lang: "en" };

let db: TestDb;
let root: string;
beforeAll(async () => {
  db = await withTestDb();
}, 120_000);
afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
  if (root) rmSync(root, { recursive: true, force: true });
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "mdeps-")));
});

async function world(limitInr = 400, enabled = true) {
  const videoId = (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: brief.topic })).id;
  await createFilm(db.pool, videoId, brief, limitInr, crypto.randomUUID());
  const id = await insertQueuedStage(db.pool, { videoId, name: "draft", inputHash: "h" });
  const claim = (await claimStage(db.pool, { id, inputHash: "h", workerId: "w1", ttlMs: 600_000 }))!;
  const abort = new AbortController();
  const config = buildEngineConfig(new Map<string, unknown>([["engine.enabled", enabled]]));
  const ctx = createStageContext({ stage: { id, name: "draft", inputHash: "h", videoId }, claim, config, signal: abort.signal, paid: createPgPaidCallPorts(db.pool) }).ctx;
  const args = async (): Promise<FilmWiringArgs> => ({
    db: db.pool, ctx, root, film: (await loadFilm(db.pool, videoId))!, stage: {} as StageDeps,
    engine: { root: path.join(root, "engine"), command: { cmd: process.execPath, prefix: [FAKE] }, killGraceMs: 200 },
  });
  return { videoId, claim, ctx, abort, args, film: async () => (await loadFilm(db.pool, videoId))! };
}
const request = (job: Record<string, unknown>): AiRequest => ({ step: "treatment", prompt: JSON.stringify(job), session: { id: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91", resume: false }, seed: "treatment", search: true, inputs: {}, keepWork: false, effort: "high" });
const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("never happened");
};

describe("filmDeps", () => {
  it("refuses while the engine is switched off", async () => {
    const w = await world(400, false);
    await expect(filmDeps(await w.args())).rejects.toThrow("The new engine is switched off in Settings.");
  });

  it("a film whose saved style is not one the app has starts nothing", async () => {
    const w = await world();
    const a = await w.args();
    (a.film.brief as { style?: string }).style = "../../core";
    await expect(filmDeps(a)).rejects.toThrow("This film's style is not one the app has.");
  });

  it("a stop-motion film is English only, and its drawing run starts nothing without a priced picture maker", async () => {
    const w = await world();
    const tamil = await w.args();
    Object.assign(tamil.film.brief, { style: "clay", lang: "ta" });
    await expect(filmDeps(tamil)).rejects.toThrow("Stop-motion films are English only for now.");
    const a = await w.args();
    (a.film.brief as { style?: string }).style = "clay";
    const deps = await filmDeps(a);
    const r = await deps.ai({ ...request({ mode: "replay", file: CAPTURED }), step: "build", seed: "film" });
    expect(r).toMatchObject({ ok: false, limit: false, notStarted: true, usd: 0 });
    expect((r as { message: string }).message).toMatch(/Stop-motion pictures are off or have no price/);
  });

  it("stops a run at this film's own limit, and what it used is counted once", async () => {
    const w = await world(50); // ₹50 at ₹95.05 a dollar is about $0.526
    const a = await w.args();
    a.film.state.spentUsd = 0.1;
    await saveFilmState(db.pool, w.claim, w.videoId, a.film.state);
    const deps = await filmDeps(a);
    const r = await deps.ai(request({ mode: "replay", file: CAPTURED }));
    expect(r).toMatchObject({ ok: false, limit: false, message: "Stopped: this film reached about ₹59, over its ₹50 limit." });
    expect(r.usd).toBeCloseTo(0.51802, 4);
    expect((await w.film()).liveUsd).toBeCloseTo(0.61802, 4); // saved at the stop, before the film's state is
    a.film.state.spentUsd += r.usd; // what runFilm does next
    await deps.save(a.film.state);
    const again = await filmDeps(await w.args());
    expect(again).toBeDefined();
    expect((await w.film()).state.spentUsd).toBeCloseTo(0.61802, 4);
    expect((await w.film()).state.rows.filter((x) => x.step === "stopped run")).toEqual([]);
  }, 30_000);

  it("a film already over its limit starts no run at all, so Retry does not pay to send its context again", async () => {
    const w = await world(50);
    const a = await w.args();
    a.film.state.spentUsd = 0.7; // about ₹67
    await saveFilmState(db.pool, w.claim, w.videoId, a.film.state);
    const deps = await filmDeps(a);
    const r = await deps.ai(request({ mode: "replay", file: CAPTURED }));
    expect(r).toMatchObject({ ok: false, limit: false, usd: 0, message: expect.stringContaining("over its ₹50 limit") });
    expect((await db.pool.query("select count(*)::int as n from engine_runs where video_id = $1", [w.videoId])).rows[0].n).toBe(0);
  });

  // The wiring: what the AI's stream shows moves the film step's bar while the run is still going.
  it("moves the film step's bar from the AI's own stream, before the AI reports anything", async () => {
    const w = await world();
    const seen: Array<[number, string | undefined]> = [];
    const a = await w.args();
    a.ctx = { ...a.ctx, stage: { ...a.ctx.stage, name: "render" }, progress: (n, note) => seen.push([n, note]) };
    const deps = await filmDeps(a);
    const running = deps.ai({ ...request({ mode: "replay", file: CAPTURED }), step: "build" });
    await until(async () => seen.some(([, note]) => /^The AI is working/.test(note ?? "")));
    w.abort.abort(new Error("done looking"));
    await expect(running).rejects.toThrow(/done looking/);
    expect(seen[0]![1]).toMatch(/^The AI is drawing the film/); // the step says so first, before the AI writes anything
    expect(seen.at(-1)![1]).toMatch(/^The AI is working: about [\d,]+ characters written so far$/);
  }, 30_000);

  it("saves the spend while the run is still going, and the next try after a crash starts from it", async () => {
    const w = await world();
    const deps = await filmDeps(await w.args());
    const running = deps.ai(request({ mode: "replay", file: CAPTURED })); // keeps going until stopped
    await until(async () => (await w.film()).liveUsd > 0.5);
    expect((await w.film()).state.spentUsd).toBe(0);
    w.abort.abort(new Error("the worker is going away"));
    await expect(running).rejects.toThrow(/going away/); // and then the state is never saved: as after a crash
    const a = await w.args();
    await filmDeps(a);
    const f = await w.film();
    expect(f.state.spentUsd).toBeCloseTo(0.51802, 4);
    expect(f.state.rows).toMatchObject([{ step: "stopped run", usd: expect.closeTo(0.51802, 4) }]);
    expect(a.film.state.spentUsd).toBeCloseTo(0.51802, 4); // the state handed to the film run holds it too
    await filmDeps(await w.args());
    expect((await w.film()).state.rows).toHaveLength(1); // added once
  }, 30_000);

  it("a normal run whose live estimate ran above its real cost leaves no stopped-run row", async () => {
    const w = await world();
    const a = await w.args();
    const deps = await filmDeps(a);
    const r = await deps.ai(request({ mode: "replay", file: CAPTURED, endMs: 50 })); // the result reports $0.25, less than the live figure
    if (!r.ok) throw new Error(JSON.stringify(r));
    a.film.state.spentUsd += r.usd;
    await deps.save(a.film.state);
    expect((await w.film()).liveUsd).toBeCloseTo(0.25, 6);
    await filmDeps(await w.args());
    expect((await w.film()).state.rows).toEqual([]);
  }, 30_000);

  it("has no sample-frame step", async () => {
    const deps = await filmDeps(await (await world()).args());
    await expect(deps.frames([1])).rejects.toThrow(/sample-frame/);
  });
});
