import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { createStageContext } from "@/server/core/stage-handler";
import { createFilm, loadFilm } from "@/server/db/films";
import { RendererUnavailable } from "@/server/mango/blender-renderer";
import { createPgPaidCallPorts } from "@/server/db/paid-call-adapter";
import { claimStage, insertQueuedStage } from "@/server/db/stages";
import { createVideoRow } from "@/server/db/videos";
import { filmDeps, type FilmWiringArgs } from "@/server/mango/deps";
import type { FilmBrief } from "@/server/mango/prompts";
import { seedsFor } from "@/server/mango/seeds";
import type { StageDeps } from "@/worker/stages/deps";
import { withTestDb, type TestDb } from "../../support/db";

// How a 3D film is wired: refused before anything is spent when it cannot be drawn, its own reading material, and the
// frames cleared once it is done. Real database; the renderer is a stand-in.

const brief: FilmBrief = { topic: "How a lock works", size: "1080x1920", seconds: [60, 90], lang: "en", style: "blender-3d" };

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
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "bdeps-")));
});

function renderer(why: string | null) {
  const seen = { jobs: [] as string[], cleaned: [] as string[] };
  const r = {
    ready: async () => why,
    clean: async (_c: unknown, id: string) => { seen.cleaned.push(id); },
    async run(_c: unknown, req: { videoId: string; job: { kind: string; times?: number[] } }) {
      seen.jobs.push(req.job.kind);
      const dir = path.join(root, "videos", req.videoId, "mango", "stills");
      mkdirSync(dir, { recursive: true });
      const files = (req.job.times ?? []).map((t) => { writeFileSync(path.join(dir, `t_${t}.jpg`), "j"); return `stills/t_${t}.jpg`; });
      return { where: "gpu" as const, files, code: 0, lines: [] };
    },
    finish: async () => ({ finalPath: "", mixPath: "" }),
  };
  return { r: r as unknown as NonNullable<FilmWiringArgs["renderer"]>, seen };
}

async function world(over: Partial<FilmBrief> = {}) {
  const videoId = (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: brief.topic })).id;
  await createFilm(db.pool, videoId, { ...brief, ...over }, 400, crypto.randomUUID());
  const id = await insertQueuedStage(db.pool, { videoId, name: "draft", inputHash: "h" });
  const claim = (await claimStage(db.pool, { id, inputHash: "h", workerId: "w1", ttlMs: 600_000 }))!;
  const config = buildEngineConfig(new Map<string, unknown>([["engine.enabled", true]]));
  const ctx = createStageContext({ stage: { id, name: "draft", inputHash: "h", videoId }, claim, config, signal: new AbortController().signal, paid: createPgPaidCallPorts(db.pool) }).ctx;
  const args = async (r: FilmWiringArgs["renderer"]): Promise<FilmWiringArgs> => ({ db: db.pool, ctx, root, film: (await loadFilm(db.pool, videoId))!, stage: {} as StageDeps, renderer: r });
  return { videoId, args };
}
const FAKE = path.resolve("tests/fixtures/fake-claude.mjs");

describe("a 3D film's wiring", () => {
  it("starts nothing when the Mac cannot draw it, or it is not tall", async () => {
    const w = await world();
    await expect(filmDeps(await w.args(renderer("3D films need the Mac render helper with Blender: it does not answer.").r))).rejects.toThrow(/need the Mac render helper/);
    const wide = await world({ size: "1920x1080" });
    await expect(filmDeps(await wide.args(renderer(null).r))).rejects.toThrow(/tall/);
  });

  it("fixes the owner's kept objects for the film before any AI run, once", async () => {
    const w = await world();
    const { r } = renderer(null);
    const deps = await filmDeps(await w.args(r));
    const list = path.join(deps.filmDir, "kept3d", "catalog.json");
    expect(JSON.parse(readFileSync(list, "utf8"))).toEqual({});
    writeFileSync(list, '{"crane":{}}');
    await filmDeps(await w.args(r));
    expect(readFileSync(list, "utf8")).toBe('{"crane":{}}');
  });

  it("draws its sample frames with the 3D renderer", async () => {
    const w = await world();
    const { r, seen } = renderer(null);
    const deps = await filmDeps(await w.args(r));
    mkdirSync(path.join(deps.workDir, "film"), { recursive: true });
    writeFileSync(path.join(deps.workDir, "film", "film.py"), "x");
    const files = await deps.frames([1, 2.5]);
    expect(seen.jobs).toEqual(["stills"]);
    expect(files).toEqual(["review/t_1.jpg", "review/t_2.5.jpg"]);
    expect(readdirSync(path.join(deps.outDir, "review")).sort()).toEqual(["t_1.jpg", "t_2.5.jpg"]);
  });

  it("clears the drawn frames once, only when the film is rendered", async () => {
    const w = await world();
    const { r, seen } = renderer(null);
    const a = await w.args(r);
    const deps = await filmDeps(a);
    const s = a.film.state;
    await deps.save(s);
    s.finalPath = "x";
    s.checks = ["a check failed"]; // rendered once, the fix round is still to come
    await deps.save(s);
    expect(seen.cleaned).toEqual([]);
    s.done.push("render");
    await deps.save(s);
    await deps.save(s);
    expect(seen.cleaned).toEqual([w.videoId]);
  });
});

describe("what each run may read", () => {
  const list = async (kind: "treatment" | "film", style: "blender-3d" | "whiteboard") => {
    const scratch = mkdtempSync(path.join(tmpdir(), "seed-"));
    const seeds = await seedsFor(kind, scratch, style);
    const out: string[] = [];
    for (const d of seeds.refDirs ?? []) for (const f of readdirSync(d.from, { recursive: true }) as string[]) out.push(`${d.to}/${f}`);
    rmSync(scratch, { recursive: true, force: true });
    return out;
  };
  it("a 3D treatment gets the directing guide and the style, no demo", async () => {
    expect((await list("treatment", "blender-3d")).sort()).toEqual(["guides/DIRECTOR.md", "style/STYLE.md"]);
  });
  it("a 3D drawing run gets the 3D guide, style with demo, kit, skills and the sound library only", async () => {
    const files = await list("film", "blender-3d");
    for (const f of ["guides/DIRECTOR.md", "guides/TECHNIQUE.md", "style/STYLE.md", "style/DEMO.md", "style/poster.jpg", "style/demo/film.py", "kit/kit.py", "skills/INDEX.md", "skills/core.md", "core/audio/sfx.py"]) expect(files, f).toContain(f);
    expect(files.filter((f) => f.startsWith("core/") && !f.startsWith("core/audio"))).toEqual([]);
    expect(files.join()).not.toMatch(/three|\.woff2/);
  });
  it("a web page film reads what it read before", async () => {
    expect((await list("treatment", "whiteboard")).sort()).toEqual(["guides/DIRECTOR.md", "style/STYLE.md"]);
    const files = await list("film", "whiteboard");
    for (const f of ["guides/TECHNIQUE.md", "style/demo/engine/wb.js", "core/lib.js"]) expect(files).toContain(f);
  });
});

describe("a browser cartoon film's wiring", () => {
  it("is drawn by the browser drawer: without the helper's graphics chip nothing starts", async () => {
    const w = await world({ style: "cartoon-world" });
    await expect(filmDeps(await w.args(undefined))).rejects.toThrow(/graphics chip/);
  });

  it("stops the AI's run when the drawer dies under it, and says to retry", async () => {
    const w = await world({ style: "cartoon-world" });
    const { r } = renderer(null);
    r.run = async () => { throw new RendererUnavailable("The graphics chip stopped answering. Press retry."); };
    const deps = await filmDeps({ ...(await w.args(r)), engine: { root: path.join(root, "engine"), command: { cmd: process.execPath, prefix: [FAKE] }, killGraceMs: 200 } });
    const prompt = JSON.stringify({ mode: "call", tool: "still", arguments: { times: [1] } });
    await expect(deps.ai({ step: "build", prompt, session: { id: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91", resume: false }, seed: "film", search: false, inputs: {}, keepWork: false, effort: "high" })).rejects.toThrow("The graphics chip stopped answering. Press retry.");
  }, 30_000);

  it("draws sample frames, makes no model files and clears nothing", async () => {
    const w = await world({ style: "cartoon-world" });
    const { r, seen } = renderer(null);
    const deps = await filmDeps(await w.args(r));
    expect(deps.object).toBeUndefined();
    mkdirSync(path.join(deps.workDir, "film"), { recursive: true });
    writeFileSync(path.join(deps.workDir, "film", "film.js"), "x");
    expect(await deps.frames([1])).toEqual(["review/t_1.jpg"]);
    const film = (await loadFilm(db.pool, w.videoId))!;
    await deps.save({ ...film.state, done: ["render"], finalPath: "final.mp4" });
    expect(seen.cleaned).toEqual([]);
    expect(readFileSync(path.join(deps.filmDir, "kept3d", "catalog.json"), "utf8")).toBe("{}");
  });
});
