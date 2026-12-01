import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { approvalReaders } from "@/server/db/approval-readers";
import { loadFilm } from "@/server/db/films";
import { advanceAll, forceRerunStage, rerunStage } from "@/server/db/pipeline";
import { getEngineConfig } from "@/server/db/engine-config";
import { continueTestFilm, startTestFilm, type TestFilmArgs } from "@/server/mango/film-command";
import type { FilmWiring, FilmWiringArgs } from "@/server/mango/deps";
import type { AiRequest } from "@/server/mango/steps";
import type { StageDeps } from "@/worker/stages/deps";
import { withTestDb, type TestDb } from "../../support/db";

// THE 3D TEST FILM, from the command to a finished file, with a stand-in AI, voice and renderer. Real database and real
// film steps. And the safety line: the app's worker must never pick such a film up and run it on its own.

const brief = { topic: "How a lock works", seconds: [60, 90] as [number, number], lang: "en" as const };

let db: TestDb;
let root: string;
beforeAll(async () => { db = await withTestDb(); }, 120_000);
afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
  if (root) rmSync(root, { recursive: true, force: true });
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "brh-")));
});

function world(why: string | null = null) {
  const ai: string[] = [];
  const jobs: string[] = [];
  let voiced = 0;
  const renderer = {
    ready: async () => why,
    clean: async () => { jobs.push("clean"); },
    async run(_c: unknown, req: { videoId: string; job: { kind: string; times?: number[] } }) {
      jobs.push(req.job.kind);
      const dir = path.join(root, "videos", req.videoId, "mango", "stills");
      mkdirSync(dir, { recursive: true });
      return { where: "gpu" as const, code: 0, lines: [], files: (req.job.times ?? []).map((t) => { writeFileSync(path.join(dir, `t_${t}.jpg`), "j"); return `stills/t_${t}.jpg`; }) };
    },
    finish: async () => ({ finalPath: "", mixPath: "" }),
  } as unknown as NonNullable<FilmWiringArgs["renderer"]>;
  const write = (w: FilmWiring, files: Record<string, string>) => {
    mkdirSync(path.join(w.workDir, "film"), { recursive: true });
    mkdirSync(w.filmDir, { recursive: true });
    for (const [name, body] of Object.entries(files)) for (const base of [path.join(w.workDir, "film"), w.filmDir]) writeFileSync(path.join(base, name), body);
  };
  const args = async (): Promise<Omit<TestFilmArgs, "videoId" | "decision">> => ({
    db: db.pool, root, config: { ...(await getEngineConfig(db.pool)), engine: { ...(await getEngineConfig(db.pool)).engine, enabled: true } }, stage: {} as StageDeps, signal: new AbortController().signal, log: () => undefined, renderer,
    override: (w) => ({
      async ai(r: AiRequest) {
        ai.push(r.step);
        if (r.step === "treatment") write(w, { "FACTS.md": "No facts needed.", "TREATMENT.md": "plan", "lines.json": JSON.stringify([{ id: "n01", text: "A lock has pins." }]) });
        if (r.step === "look") write(w, { "film.py": "x", "FRAMES.json": "[1, 2.5, 4]" });
        return { ok: true as const, usd: 0, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUsdEquiv: 0 } as never, turns: 1 };
      },
      async voice() { voiced++; return { durations: { n01: 2 }, words: {}, warnings: [], spentMicroUsd: 0 }; },
      async render() {
        const out = path.join(w.outDir, "final.mp4");
        writeFileSync(out, "film");
        return { finalPath: out, failures: [] };
      },
    }),
  });
  return { ai, jobs, voiced: () => voiced, args };
}
const enqueued: string[] = [];
const queue = { enqueue: async (id: string) => { enqueued.push(id); } };

describe("a 3D test film", () => {
  it("is never picked up by the app's worker, which would spend on it by itself", async () => {
    const videoId = await startTestFilm(db.pool, brief);
    enqueued.length = 0;
    const swept = await advanceAll(db.pool, queue as never, approvalReaders);
    expect(swept.enqueued).toEqual([]);
    expect(enqueued).toEqual([]);
    expect((await db.pool.query("select 1 from stage_runs where video_id = $1", [videoId])).rowCount).toBe(0);
    // Nor can the app's own run-again buttons start a step on it.
    await expect(rerunStage(db.pool, queue as never, videoId, "draft", approvalReaders)).rejects.toThrow(/cancelled/);
    await expect(forceRerunStage(db.pool, queue as never, videoId, "qa", approvalReaders)).rejects.toThrow(/cancelled/);
    expect(enqueued).toEqual([]);
    const film = (await loadFilm(db.pool, videoId))!;
    expect(film.brief).toMatchObject({ style: "blender-3d", size: "1080x1920" });
    expect(film.state.reviewFrames).toBe(true);
  });

  it("stops at the plan and at the test pictures, takes notes, and finishes", async () => {
    const w = world();
    const videoId = await startTestFilm(db.pool, brief);
    const step = async (decision?: TestFilmArgs["decision"]) => continueTestFilm({ ...(await w.args()), videoId, ...(decision && { decision }) });

    let r = await step();
    expect(r.outcome).toMatchObject({ status: "waiting", gate: "treatment" });
    expect(readdirSync(path.join(r.outDir, "review")).sort()).toEqual(["FACTS.md", "TREATMENT.md", "lines.json"]);
    expect(w.voiced()).toBe(0);

    r = await step({ approve: true });
    expect(r.outcome).toMatchObject({ status: "waiting", gate: "look" });
    expect(readdirSync(path.join(r.outDir, "review")).sort()).toEqual(["t_1.jpg", "t_2.5.jpg", "t_4.jpg"]);
    expect(w.ai).toEqual(["treatment", "look"]);
    expect(w.voiced()).toBe(1);

    r = await step({ notes: "brighter" });
    expect(r.outcome).toMatchObject({ status: "waiting", gate: "look" });
    expect(w.ai).toEqual(["treatment", "look", "look"]);

    r = await step({ approve: true });
    expect(r.outcome).toMatchObject({ status: "done", failures: [] });
    expect(w.ai).toEqual(["treatment", "look", "look", "build"]);
    expect(w.voiced()).toBe(1);
    expect(w.jobs.filter((j) => j === "clean")).toHaveLength(1);
    expect(existsSync(path.join(r.outDir, "final.mp4"))).toBe(true);
    expect(readFileSync(path.join(r.outDir, "report.md"), "utf8")).toContain("How a lock works");
    // Every run left its stage record closed, and the worker still sees nothing to do.
    expect((await db.pool.query("select 1 from stage_runs where video_id = $1 and status = 'running'", [videoId])).rowCount).toBe(0);
    expect((await advanceAll(db.pool, queue as never, approvalReaders)).enqueued).toEqual([]);
  }, 60_000);

  it("uses no AI and no voice when the Mac cannot draw it", async () => {
    const w = world("3D films need the Mac render helper with Blender: it does not answer.");
    const videoId = await startTestFilm(db.pool, brief);
    await expect(continueTestFilm({ ...(await w.args()), videoId })).rejects.toThrow(/need the Mac render helper/);
    expect(w.ai).toEqual([]);
    expect(w.voiced()).toBe(0);
    expect((await db.pool.query("select 1 from stage_runs where video_id = $1 and status = 'running'", [videoId])).rowCount).toBe(0);
  });

  it("refuses to drive a film the app made", async () => {
    const w = world();
    const videoId = await startTestFilm(db.pool, brief);
    await db.pool.query("update videos set status = 'waiting' where id = $1", [videoId]);
    await expect(continueTestFilm({ ...(await w.args()), videoId })).rejects.toThrow(/not a 3D test film/);
    await expect(continueTestFilm({ ...(await w.args()), videoId: crypto.randomUUID() })).rejects.toThrow(/not a 3D test film/);
    expect(w.ai).toEqual([]);
  });
});
