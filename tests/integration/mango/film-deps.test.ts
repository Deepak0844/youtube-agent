import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Box } from "@/server/box/plan";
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
import { modelsUsed } from "@/server/mango/credits";
import { modelCache } from "@/server/models/cache";
import { saveSubject } from "@/server/models/subject";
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
const request = (job: Record<string, unknown>): AiRequest => ({ step: "treatment", prompt: JSON.stringify(job), session: { id: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91", resume: false }, seed: "treatment", search: true, inputs: {}, keepWork: false });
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

  it("the director check runs apart: the drawing files stay as they were and nothing is copied back", async () => {
    const w = await world();
    const a = await w.args();
    const work = path.join(root, "engine", "videos", w.videoId, "engine", "work", "film");
    const kept = path.join(root, "videos", w.videoId, "mango");
    for (const d of [work, kept, path.join(root, "videos", w.videoId, "mango-review")]) mkdirSync(d, { recursive: true });
    writeFileSync(path.join(work, "film.js"), "drawing");
    writeFileSync(path.join(kept, "film.js"), "saved");
    writeFileSync(path.join(root, "videos", w.videoId, "mango-review", "lines.txt"), "1 n01: Hi.");
    const deps = await filmDeps(a);
    const r = await deps.ai({ ...request({ mode: "ok" }), step: "review", seed: "review", search: false });
    expect(r.ok).toBe(true);
    expect(readFileSync(path.join(work, "film.js"), "utf8")).toBe("drawing");
    expect(readFileSync(path.join(kept, "film.js"), "utf8")).toBe("saved");
    expect(existsSync(path.join(root, "engine", "review", "videos", w.videoId, "engine", "work", "ref", "review", "lines.txt"))).toBe(true);
  }, 30_000);

  it("builds the director check's sheets: two pictures a line, 24 to a sheet", async () => {
    const w = await world();
    const a = await w.args();
    (a.film.brief as { style?: string }).style = "cartoon-world";
    const film = path.join(root, "videos", w.videoId, "mango");
    const work = path.join(root, "engine", "videos", w.videoId, "engine", "work", "film");
    mkdirSync(work, { recursive: true });
    writeFileSync(path.join(work, "film.js"), "drawing");
    const ids = Array.from({ length: 13 }, (_, i) => `n${String(i + 1).padStart(2, "0")}`);
    const picture = path.join(root, "p.jpg");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=1080x1920", "-frames:v", "1", picture]);
    a.ctx = { ...a.ctx, attemptDir: root }; // the real stage gives every attempt a folder of its own
    a.approvedLines = ids.map((id) => ({ id, text: `Line ${id}.` }));
    a.renderer = {
      ready: async () => null,
      run: async (_ctx: unknown, req: { job: { kind: string; times?: number[] } }) => {
        if ((req.job.times?.length ?? 0) > 24) throw new Error("stills takes at most 24 times");
        if (req.job.kind === "stills") rmSync(path.join(film, "stills"), { recursive: true, force: true });
        mkdirSync(path.join(film, "stills"), { recursive: true });
        if (req.job.kind === "events") writeFileSync(path.join(film, "events.json"), JSON.stringify({ lines: Object.fromEntries(ids.map((id, i) => [id, i * 3])) }));
        const files = (req.job.times ?? []).map((t) => (copyFileSync(picture, path.join(film, "stills", `t_${t}.jpg`)), `stills/t_${t}.jpg`));
        return { where: "gpu", files, code: 0, lines: [] };
      },
    } as unknown as FilmWiringArgs["renderer"];
    const deps = await filmDeps(a);
    const durations = Object.fromEntries(ids.map((id) => [id, 2]));
    expect(await deps.reviewSheet!(durations)).toBe(true);
    const out = path.join(root, "videos", w.videoId, "mango-review");
    expect(readdirSync(out).sort()).toEqual(["lines.txt", "sheet-1.jpg", "sheet-2.jpg"]);
    expect(await deps.reviewSheet!(durations, ["n02"])).toBe(true);
    expect(readFileSync(path.join(out, "lines.txt"), "utf8")).toBe("1 n02: Line n02.");
  }, 60_000);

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

  const openBox = (fail?: () => boolean) => {
    const log: string[] = [];
    const box: Box = {
      start: async () => { if (fail?.()) throw new Error("The box could not start: no image"); log.push("start"); },
      run: async (_id, command) => { log.push(`run ${command}`); return { code: 0, output: "", timedOut: false }; },
      hosts: async () => ["polyhaven.com"],
      stop: async () => { log.push("stop"); },
      sweep: async () => {}, pause: async () => {},
    };
    return { log, box };
  };
  const openArgs = async (box: Box) => {
    const w = await world();
    const a = await w.args();
    (a.film.brief as { style?: string }).style = "anything-3d";
    a.box = box;
    return { w, a };
  };

  it("a free-form 3D film starts nothing when the box cannot start", async () => {
    const { w, a } = await openArgs(openBox(() => true).box);
    await expect(filmDeps(a)).rejects.toThrow("The box could not start: no image");
    expect((await db.pool.query("select count(*)::int as n from engine_runs where video_id = $1", [w.videoId])).rows[0].n).toBe(0);
  });

  it("a drawing run whose box cannot start is not started and costs nothing", async () => {
    let broken = false;
    const { a } = await openArgs(openBox(() => broken).box);
    const deps = await filmDeps(a);
    broken = true;
    expect(await deps.ai({ ...request({ mode: "ok" }), step: "build", seed: "film" })).toMatchObject({ ok: false, notStarted: true, usd: 0 });
  });

  it("gives a drawing run the terminal in a box that is stopped afterwards, and remembers where it went", async () => {
    const { log, box } = openBox();
    const { w, a } = await openArgs(box);
    const deps = await filmDeps(a);
    log.length = 0;
    const running = deps.ai({ ...request({ mode: "call", tool: "run", arguments: { command: "echo hi" } }), step: "build", seed: "film" });
    await until(async () => log.includes("run echo hi"));
    w.abort.abort(new Error("the owner stopped it"));
    await expect(running).rejects.toThrow(/owner stopped/);
    expect(log).toEqual(["start", "run echo hi", "stop"]);
    expect(JSON.parse(readFileSync(path.join(root, "videos", w.videoId, "box-hosts.json"), "utf8"))).toEqual(["polyhaven.com"]);
  }, 30_000);

  it("a research run gets no box", async () => {
    const { log, box } = openBox();
    const { a } = await openArgs(box);
    const deps = await filmDeps(a);
    log.length = 0;
    await deps.ai(request({ mode: "ok" }));
    expect(log).toEqual([]);
  }, 30_000);

  const modelCalls = async (kit: 1 | 2): Promise<string[]> => {
    const seen: string[] = [];
    const { w, a } = await openArgs(openBox().box);
    if (kit === 2) a.film.state.kit = 2;
    else delete a.film.state.kit;
    a.modelSources = { getKey: async () => null, fetch: async (url) => { seen.push(url); return Response.json({}); } };
    const deps = await filmDeps(a);
    const running = deps.ai({ ...request({ mode: "call", tool: "find_model", arguments: { what: "cement mixer" } }), step: "build", seed: "film" });
    if (kit === 2) await until(async () => seen.length > 0);
    else await new Promise((r) => setTimeout(r, 2000)); // a tool that is not offered is never run
    w.abort.abort(new Error("the owner stopped it"));
    await running.catch(() => undefined);
    return seen;
  };

  it("kit-2 anything-3d build offers find_model and get_model", async () => {
    expect((await modelCalls(2)).some((u) => u.startsWith("https://api.polyhaven.com/"))).toBe(true);
  }, 30_000);

  it("a kit-1 film does not", async () => {
    expect(await modelCalls(1)).toEqual([]);
  }, 30_000);

  it("puts the owner's picked subject into each drawing run's film, with its pieces pictures, and credits it", async () => {
    const { w, a } = await openArgs(openBox().box);
    a.film.state.kit = 2;
    const src = path.join(root, "src.glb");
    writeFileSync(src, "glb");
    await modelCache(root).put("sketchfab:8d1d", src, { id: "sketchfab:8d1d", source: "sketchfab", name: "Concrete Mixer Truck", licence: "CC-BY", author: "doty", url: "https://sketchfab.com/3d-models/8d1d", triangles: 10, bytes: 3, keptAt: "2026-12-11T00:00:00.000Z" });
    mkdirSync(path.join(root, "videos", w.videoId, "subject"), { recursive: true });
    for (const side of ["front", "side", "back"]) writeFileSync(path.join(root, "videos", w.videoId, "subject", `${side}.jpg`), side);
    writeFileSync(path.join(root, "videos", w.videoId, "subject", "model.glb"), "own"); // this film's copy: another film re-slimming the shared one cannot move its pieces
    const pieces = [{ n: 1, node: 4, triangles: 8, size: [2, 1, 1] as [number, number, number], center: [0, 0.5, 0] as [number, number, number] }];
    await saveSubject(db.pool, w.videoId, { status: "chosen", model: { id: "sketchfab:8d1d", source: "sketchfab", name: "Concrete Mixer Truck", author: "doty", licence: "CC-BY", url: "https://sketchfab.com/3d-models/8d1d", triangles: 10, size: [2, 1, 1], pieces, smallPieces: 0, pictures: ["front", "side", "back"].map((x) => `videos/${w.videoId}/subject/${x}.jpg`) } });
    const deps = await filmDeps(a);
    await deps.ai({ ...request({ mode: "ok" }), step: "build", seed: "film", keepWork: true });
    const mango = path.join(root, "videos", w.videoId, "mango");
    expect(readFileSync(path.join(mango, "assets", "models", "sketchfab-8d1d.glb"), "utf8")).toBe("own");
    expect(JSON.parse(readFileSync(path.join(mango, "subject.json"), "utf8"))).toEqual({ file: "assets/models/sketchfab-8d1d.glb", pieces });
    expect(readFileSync(path.join(root, "engine", "videos", w.videoId, "engine", "work", "ref", "subject", "side.jpg"), "utf8")).toBe("side");
    expect(await modelsUsed(mango)).toEqual([expect.objectContaining({ id: "sketchfab:8d1d", file: "assets/models/sketchfab-8d1d.glb", author: "doty", licence: "CC-BY" })]);
  }, 30_000);

  it("copies the model files of a free-form film", async () => {
    const { w, a } = await openArgs(openBox().box);
    const work = path.join(root, "engine", "videos", w.videoId, "engine", "work", "film", "assets");
    mkdirSync(work, { recursive: true });
    writeFileSync(path.join(work, "car.glb"), "model");
    const deps = await filmDeps(a);
    await deps.ai({ ...request({ mode: "ok" }), step: "build", seed: "film", keepWork: true });
    expect(existsSync(path.join(root, "videos", w.videoId, "mango", "assets", "car.glb"))).toBe(true);
  }, 30_000);

  it("has no sample-frame step", async () => {
    const deps = await filmDeps(await (await world()).args());
    await expect(deps.frames([1])).rejects.toThrow(/sample-frame/);
  });
});
