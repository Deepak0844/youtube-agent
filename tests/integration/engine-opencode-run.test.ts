import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { createVideoRow } from "@/server/db/videos";
import { runEngine, type EngineDeps } from "@/server/engine/run";
import { withTestDb, type TestDb } from "../support/db";

// The engine launcher on OpenCode (ADR 0016) with a scripted fake that replays real OpenCode output.

const FAKE = path.resolve("tests/fixtures/fake-opencode.mjs");
const STAGE = "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91";
const SESSION = "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e92";
const NOW = new Date("2026-11-13T12:00:00Z");
let db: TestDb;
let root: string;
beforeAll(async () => {
  db = await withTestDb();
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "eng-oc-")));
});
afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
});

const on = { ...buildEngineConfig(new Map()).engine, enabled: true };
const deps = (over: Partial<EngineDeps> = {}): EngineDeps => ({
  db: db.pool, root, config: on, command: { cmd: process.execPath, prefix: [FAKE] },
  openCode: { bin: "/x/opencode", version: "2.4.1", dataHome: "/d", cacheHome: "/c", stateHome: "/s" },
  env: { PATH: process.env.PATH, HOME: process.env.HOME, USER: "u", LANG: "C", TERM: "dumb", DATABASE_URL: "postgres://secret", ANTHROPIC_API_KEY: "sk-secret" },
  tools: () => [], now: () => NOW, killGraceMs: 200, ...over,
});
const video = async () => (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: "engine" })).id;
const req = (videoId: string, job: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ videoId, stageRunId: STAGE, kind: "film" as const, runner: "opencode" as const, model: "opencode/mimo-v2.6-flash-free", prompt: JSON.stringify(job), long: false, signal: new AbortController().signal, ...over });
const row = async (videoId: string) => (await db.pool.query("select status, cost_usd_equiv::text as cost, turns, error from engine_runs where video_id = $1 order by started_at desc limit 1", [videoId])).rows[0];
const seen = (videoId: string) => JSON.parse(readFileSync(path.join(root, "videos", videoId, "engine", "work", "seen.json"), "utf8")) as { args: string[]; env: Record<string, string>; cwd: string; prompt: string };

describe("runEngine on OpenCode", () => {
  it("runs inside work/ with the locked environment; the prompt is not an argument", async () => {
    const v = await video();
    const r = await runEngine(deps(), req(v, { fixture: "tool-and-text" }));
    if (!r.ok) throw new Error(JSON.stringify(r));
    const s = seen(v);
    expect(s.cwd).toBe(path.join(root, "videos", v, "engine", "work"));
    expect(s.args).toEqual(["--standalone", "run", "--archived", "--agent", "film", "-m", "opencode/mimo-v2.6-flash-free", "--format", "json"]);
    expect(s.env.HOME).not.toBe(process.env.HOME);
    expect(s.env.DATABASE_URL).toBeUndefined();
    expect(s.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(JSON.parse(s.env.OPENCODE_CONFIG_CONTENT!).agents.film.steps).toBe(on.maxTurns);
    expect(r.text).toContain("red");
    expect(r.turns).toBe(2);
    expect(r.usage.costUsdEquiv).toBe(0);
    expect(await row(v)).toMatchObject({ status: "succeeded", cost: "0.000000", turns: 2 });
  });

  it("tells the watcher each step's cost, and stops when told to", async () => {
    const v = await video();
    const costs: unknown[] = [];
    const r = await runEngine(deps(), req(v, { fixture: "tool-and-text" }, { watch: (m: { costUsd?: number | null }) => (costs.push(m.costUsd), "Stopped: over the limit.") }));
    expect(r).toMatchObject({ ok: false, limit: false, message: "Stopped: over the limit." });
    expect(costs[0]).toBe(0);
  });

  it("a free-limit error pauses until OpenCode's own time", async () => {
    const v = await video();
    const r = await runEngine(deps(), req(v, { fixture: "free-limit" }));
    expect(r).toMatchObject({ ok: false, limit: true, resumeAt: new Date(NOW.getTime() + 28827000) });
    expect(await row(v)).toMatchObject({ status: "limit" });
  });

  it("an unavailable model fails with a plain sentence", async () => {
    const v = await video();
    const r = await runEngine(deps(), req(v, { fixture: "unavailable" }));
    expect(r).toMatchObject({ ok: false, limit: false, message: "OpenCode could not use the model opencode/mimo-v2.6-flash-free: Upstream request failed: Model is unavailable." });
  });

  it("a run that reached its turn limit is a failure, not a finished film", async () => {
    const v = await video();
    const r = await runEngine(deps({ config: { ...on, maxTurns: 2 } }), req(v, { fixture: "steps-limit" }));
    expect(r).toMatchObject({ ok: false, message: "OpenCode used all its turns without finishing." });
  });

  it("continues OpenCode's own session id on a resumed run", async () => {
    const v = await video();
    await runEngine(deps(), req(v, { fixture: "session-continue" }, { session: { id: SESSION, resume: false } }));
    expect(seen(v).args).not.toContain("-s");
    const r = await runEngine(deps(), req(v, { fixture: "session-continue" }, { session: { id: SESSION, resume: true }, keepWork: true }));
    expect(r.ok).toBe(true);
    expect(seen(v).args[seen(v).args.indexOf("-s") + 1]).toMatch(/^ses_/);
  });

  it("a session it never had (started on Claude) asks for a new one, without starting", async () => {
    const v = await video();
    const r = await runEngine(deps({ command: { cmd: "/nonexistent-cli", prefix: [] } }), req(v, { fixture: "tool-and-text" }, { session: { id: SESSION, resume: true }, keepWork: true }));
    expect(r).toMatchObject({ ok: false, limit: false, noSession: true, message: "This film's AI conversation cannot be continued (it began on the other engine, or the app stopped early). Press Run again to start a new one." });
  });

  it("no program gives a plain sentence", async () => {
    const v = await video();
    const r = await runEngine(deps({ openCode: undefined }), req(v, { fixture: "tool-and-text" }));
    expect(r).toMatchObject({ ok: false, message: "OpenCode was not found. Install the OpenCode desktop app or set its path in Settings." });
  });

  it("the after-run check still applies", async () => {
    const v = await video();
    const r = await runEngine(deps(), req(v, { fixture: "tool-and-text", write: "../outside.txt" }));
    expect(r).toMatchObject({ ok: false, message: "The run broke its folder rules (outside the work folder: outside.txt)." });
  });

  it("cancel stops the process", async () => {
    const v = await video();
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 600);
    const r = await runEngine(deps(), req(v, { hang: true }, { signal: stop.signal }));
    expect(r).toMatchObject({ ok: false, message: "The run was cancelled." });
  });
});
