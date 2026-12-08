import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { engineRunsOfVideo, killStaleEngineRuns } from "@/server/db/engine-runs";
import { createVideoRow } from "@/server/db/videos";
import { createMeter, SEARCH_USD, type ReplyUsage } from "@/server/mango/budget";
import { runEngine, type EngineDeps } from "@/server/engine/run";
import { withTestDb, type TestDb } from "../support/db";

// The engine run launcher with a scripted fake `claude` (tests/fixtures/fake-claude.mjs): flags, folder, environment, usage,
// limits, time limit, cancel, folder-rule breaks and a worker restart.

const FAKE = path.resolve("tests/fixtures/fake-claude.mjs");
const STAGE = "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91";
let db: TestDb;
let root: string;
beforeAll(async () => {
  db = await withTestDb();
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "eng-runs-")));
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
  env: { PATH: process.env.PATH, HOME: process.env.HOME, USER: "u", LANG: "C", TERM: "dumb", DATABASE_URL: "postgres://secret", ANTHROPIC_API_KEY: "sk-secret", VAULT_KEY: "v" },
  tools: () => [], now: () => new Date("2026-11-13T12:00:00Z"), killGraceMs: 200, ...over,
});
const video = async () => (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: "engine" })).id;
const req = (videoId: string, job: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ videoId, stageRunId: STAGE, kind: "build" as const, prompt: JSON.stringify(job), long: false, signal: new AbortController().signal, ...over });
const row = async (videoId: string) => (await db.pool.query("select status, input_tokens, output_tokens, cost_usd_equiv::text as cost, turns, resume_at, error from engine_runs where video_id = $1 order by started_at desc limit 1", [videoId])).rows[0];

describe("runEngine", () => {
  it("refuses_when_engine_disabled (no process starts, no row)", async () => {
    const v = await video();
    expect(await runEngine(deps({ config: { ...on, enabled: false } }), req(v, { mode: "ok" }))).toEqual({ ok: false, limit: false, message: "The new engine is switched off in Settings." });
    expect(await row(v)).toBeUndefined();
  });

  it("a work folder holding a shortcut is refused before anything starts", async () => {
    const v = await video();
    const seed = realpathSync(mkdtempSync(path.join(tmpdir(), "eng-link-")));
    mkdirSync(path.join(seed, "brand"));
    symlinkSync("/etc/hosts", path.join(seed, "brand", "x"));
    const r = await runEngine(deps({ command: { cmd: "/nonexistent-cli", prefix: [] }, seeds: { refDirs: [{ from: path.join(seed, "brand"), to: "brand" }] } }), req(v, { mode: "ok" }));
    rmSync(seed, { recursive: true, force: true });
    expect(r).toEqual({ ok: false, limit: false, message: "The film folder holds a shortcut (work/ref/brand/x), so the run was not started." });
    expect(await row(v)).toMatchObject({ status: "failed" });
  });

  it("runs inside work/ with the build flags and records usage", async () => {
    const v = await video();
    const r = await runEngine(deps(), req(v, { mode: "args" }));
    if (!r.ok) throw new Error(JSON.stringify(r));
    const seen = JSON.parse(r.text) as { cwd: string; args: string[] };
    expect(seen.cwd).toBe(path.join(root, "videos", v, "engine", "work"));
    expect(seen.args).toContain("--strict-mcp-config");
    expect(seen.args[seen.args.indexOf("--allowedTools") + 1]).toBe("Edit(./**),Skill,mcp__engine__*");
    expect(r.usage).toEqual({ inputTokens: 1200, outputTokens: 300, costUsdEquiv: 0.25 });
    expect(await row(v)).toMatchObject({ status: "succeeded", input_tokens: "1200", output_tokens: "300", cost: "0.250000", turns: 3 });
  });

  it("a film run resumes its session in the same folder, which keeps the film", async () => {
    const v = await video();
    const session = { id: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e92", resume: false };
    await runEngine(deps(), req(v, { mode: "ok" }, { kind: "film", session }));
    const r = await runEngine(deps(), req(v, { mode: "args" }, { kind: "film", session: { ...session, resume: true }, keepWork: true, effort: "medium" }));
    if (!r.ok) throw new Error(JSON.stringify(r));
    const seen = JSON.parse(r.text) as { cwd: string; args: string[] };
    expect(seen.args[seen.args.indexOf("--resume") + 1]).toBe(session.id);
    expect(seen.args[seen.args.indexOf("--effort") + 1]).toBe("medium");
    expect(readFileSync(path.join(seen.cwd, "video.tsx"), "utf8")).toContain("meta");
    expect(await row(v)).toMatchObject({ status: "succeeded" });
  });

  it("a resumed run is priced from its own tokens: Claude Code's total also holds the earlier runs of the session", async () => {
    const v = await video();
    const session = { id: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e93", resume: false };
    const film = { kind: "film", model: "claude-sonnet-5-5" };
    const first = await runEngine(deps(), req(v, { mode: "ok" }, { ...film, session }));
    const resumed = await runEngine(deps(), req(v, { mode: "ok" }, { ...film, session: { ...session, resume: true }, keepWork: true }));
    expect(first.ok && first.usage.costUsdEquiv).toBe(0.25);
    expect(resumed.ok && resumed.usage.costUsdEquiv).toBeCloseTo(0.0054, 8); // 1200 in at $2 and 300 out at $10 a million
    expect(await row(v)).toMatchObject({ cost: "0.005400" });
  });

  it("a watcher sees each reply's usage as it arrives and can stop the run with its own sentence", async () => {
    const v = await video();
    const seen: Array<{ model: string; chars: number }> = [];
    const r = await runEngine(deps(), req(v, { mode: "spend" }, { kind: "film", watch: (m: { model: string; chars: number }) => { seen.push(m); return seen.length >= 2 ? "Stopped: over the limit." : null; } }));
    expect(r).toMatchObject({ ok: false, limit: false, message: "Stopped: over the limit." });
    expect(seen[0]).toMatchObject({ model: "claude-sonnet-5-5" });
    expect(seen[0]!.chars).toBeGreaterThan(0);
    expect(await row(v)).toMatchObject({ status: "killed", error: "Stopped: over the limit." });
  });

  it("a stopped run records what it used from the replies seen, not $0", async () => {
    const v = await video();
    let n = 0;
    await runEngine(deps(), req(v, { mode: "spend" }, { kind: "film", watch: () => (++n >= 2 ? "Stopped: over the limit." : null) }));
    const r = await row(v);
    expect(r.status).toBe("killed");
    expect(Number(r.input_tokens) + Number(r.output_tokens)).toBeGreaterThan(0);
    expect(Number(r.cost)).toBeGreaterThan(0);
  });

  // Captured from Claude Code 2.1.332 against a fake API that reports 50,000 output tokens. The `assistant` lines carry only
  // the reply's starting figure (3) and one block each; the real figure comes in message_delta. A film that read the former
  // passed its Rs 400 limit and spent Rs 460 (2026-11-30).
  const CAPTURED = path.resolve("tests/fixtures/claude-partial-stream.jsonl");

  it("the rupee stop holds on Claude Code's real live stream, where output tokens arrive only at the end of a reply", async () => {
    const v = await video();
    const meter = createMeter({ stopInr: 30, rate: 100, spentUsd: 0 }); // $0.30; this one reply is about $0.52
    const r = await runEngine(deps(), req(v, { mode: "replay", file: CAPTURED }, { kind: "film", watch: (m: ReplyUsage) => meter.watch(m) }));
    expect(r).toMatchObject({ ok: false, limit: false, message: "Stopped: this film reached about ₹52, over its ₹30 limit." });
    expect(meter.usd()).toBeCloseTo(0.51802, 5);
  }, 20_000);

  it("counts every block of a reply while it is still being written", async () => {
    const v = await video();
    const seen: number[] = [];
    await runEngine(deps(), req(v, { mode: "replay", file: CAPTURED, endMs: 50 }, { kind: "film", watch: (m: ReplyUsage) => { seen.push(m.chars); return null; } }));
    expect(Math.max(...seen)).toBe(6000); // 4,000 and 2,000 characters of text, added up, not the biggest one
  });

  // Captured from a real run with Claude's built-in search (2026-11-30): the search's own small AI call and its fee are only
  // in the result's total, never in the live replies.
  const SEARCH = path.resolve("tests/fixtures/claude-websearch-stream.jsonl");

  it("sees each built-in search as it happens, so the rupee stop counts it", async () => {
    const v = await video();
    const meter = createMeter({ stopInr: 10_000, rate: 100, spentUsd: 0 });
    const r = await runEngine(deps(), req(v, { mode: "replay", file: SEARCH, endMs: 50, quiet: true }, { kind: "film", search: true, model: "claude-sonnet-5-5", watch: (m: ReplyUsage) => meter.watch(m) }));
    expect(r.ok && r.usage.costUsdEquiv).toBeCloseTo(0.0338849, 6); // a first run: Claude Code's own total is complete
    expect(meter.usd()).toBeGreaterThanOrEqual(0.0338849);
    expect(meter.usd()).toBeLessThan(0.045);
  });

  it("a resumed run that searched is priced from its own tokens plus its searches", async () => {
    const v = await video();
    const session = { id: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e94", resume: true };
    const r = await runEngine(deps(), req(v, { mode: "replay", file: SEARCH, endMs: 50, quiet: true }, { kind: "film", search: true, model: "claude-sonnet-5-5", session, keepWork: true }));
    expect(r.ok && r.usage.costUsdEquiv).toBeCloseTo(0.0217418 + SEARCH_USD, 6);
  });

  it("records_the_model_cache_tokens_time_and_tool_calls", async () => {
    const v = await video();
    const r = await runEngine(deps(), req(v, { mode: "usage" }));
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.usage).toMatchObject({ inputTokens: 1200, outputTokens: 300, cacheReadTokens: 50_000, cacheCreationTokens: 7_000 });
    const row = (await db.pool.query("select model, cache_read_tokens, cache_creation_tokens, duration_ms, duration_api_ms, tool_calls from engine_runs where video_id = $1", [v])).rows[0];
    expect(row).toMatchObject({ model: "claude-sonnet-5", cache_read_tokens: "50000", cache_creation_tokens: "7000", duration_ms: 90_000, duration_api_ms: 60_000 });
    // our own tools by short name, everything else under "other"; counted from the assistant messages
    expect(row.tool_calls).toEqual({ check_code: 1, preview_frames: 2, check_frames: 1, other: 1 });
  });

  it("a run that reports no model or cache figures still records its tokens", async () => {
    const v = await video();
    await runEngine(deps(), req(v, { mode: "ok" }));
    const row = (await db.pool.query("select model, cache_read_tokens, tool_calls, input_tokens from engine_runs where video_id = $1", [v])).rows[0];
    expect(row).toMatchObject({ model: null, cache_read_tokens: null, tool_calls: {}, input_tokens: "1200" });
  });

  it("lists_a_videos_runs_for_the_video_page", async () => {
    const v = await video();
    await db.pool.query("insert into stage_runs (id, video_id, name, status, input_hash) values ($1, $2, 'tsx_author', 'succeeded', 'h')", [STAGE, v]);
    await runEngine(deps(), req(v, { mode: "usage" }));
    const other = await video();
    await runEngine(deps(), req(other, { mode: "ok" }));
    const rows = await engineRunsOfVideo(db.pool, v);
    expect(rows).toHaveLength(1); // only this video's runs
    expect(rows[0]).toMatchObject({ stage: "tsx_author", status: "succeeded", model: "claude-sonnet-5", turns: 3, inputTokens: 1200, outputTokens: 300, cacheReadTokens: 50_000, cacheCreationTokens: 7_000, durationMs: 90_000, toolCalls: { check_code: 1, preview_frames: 2, check_frames: 1, other: 1 } });
    expect(rows[0]!.costUsdEquiv).toBeCloseTo(0.25);
    expect(rows[0]!.startedAt).toBeInstanceOf(Date);
  });

  it("env_has_no_secrets", async () => {
    const v = await video();
    const r = await runEngine(deps(), req(v, { mode: "env" }));
    if (!r.ok) throw new Error("run failed");
    expect(JSON.parse(r.text)).toEqual(expect.arrayContaining(["HOME", "PATH", "USER"]));
    expect(r.text).not.toMatch(/DATABASE_URL|ANTHROPIC|VAULT/);
  });

  it("forbidden_write_outside_fails_the_run", async () => {
    const v = await video();
    const r = await runEngine(deps(), req(v, { mode: "outside" }));
    expect(r).toMatchObject({ ok: false, limit: false, message: expect.stringMatching(/^The run broke its folder rules \(outside the work folder: escaped\.txt\)\.$/) });
    expect(await row(v)).toMatchObject({ status: "failed" });
  });

  it("a usage limit pauses with the reset time", async () => {
    const v = await video();
    expect(await runEngine(deps(), req(v, { mode: "limit" }))).toMatchObject({ ok: false, limit: true, resumeAt: new Date("2026-11-13T14:30:00Z") });
    expect((await row(v)).status).toBe("limit");
  });

  it("a limit with no time retries after engine.limit_retry_s", async () => {
    const v = await video();
    const r = await runEngine(deps({ config: { ...on, limitRetryS: 1800 } }), req(v, { mode: "limit" }, { prompt: JSON.stringify({ mode: "limit" }) }));
    expect(r).toMatchObject({ ok: false, limit: true });
  });

  it("a not authenticated reply says to log in, and is neither a limit nor a vague error", async () => {
    const v = await video();
    expect(await runEngine(deps(), req(v, { mode: "auth" }))).toMatchObject({ ok: false, limit: false, message: "Claude Code is not logged in on this machine. Run `claude` once and log in, then run the step again." });
    expect(await row(v)).toMatchObject({ status: "failed" });
  });

  it("running out of turns and a crash are plain failures", async () => {
    const v = await video();
    expect(await runEngine(deps(), req(v, { mode: "turns" }))).toMatchObject({ ok: false, limit: false, message: "Claude used all its turns without finishing." });
    expect(await runEngine(deps(), req(v, { mode: "crash" }))).toMatchObject({ ok: false, limit: false, message: "Claude Code was cut off before it finished (the app restarted, the computer slept, or it crashed). Press Run again." });
  });

  it("timeout_kills_the_group", async () => {
    const v = await video();
    const r = await runEngine(deps({ config: { ...on, buildTimeoutS: 1 } }), req(v, { mode: "hang" }));
    expect(r).toMatchObject({ ok: false, limit: false, message: "The Claude run took longer than its 1 min limit and was stopped." });
    const kid = Number(readFileSync(path.join(root, "videos", v, "engine", "work", "kid.pid"), "utf8"));
    await new Promise((res) => setTimeout(res, 300));
    expect(() => process.kill(kid, 0)).toThrow(); // the grandchild is gone too
    expect((await row(v)).status).toBe("killed");
  }, 20_000);

  it("cancel_kills_the_group", async () => {
    const v = await video();
    const ac = new AbortController();
    setTimeout(() => ac.abort(new Error("cancelled")), 500);
    expect(await runEngine(deps(), req(v, { mode: "hang" }, { signal: ac.signal }))).toMatchObject({ ok: false, limit: false, message: "The run was cancelled." });
    expect((await row(v)).status).toBe("killed");
  }, 20_000);

  it("a second run of the same video while one is running is refused", async () => {
    const v = await video();
    const ac = new AbortController();
    const first = runEngine(deps(), req(v, { mode: "hang" }, { signal: ac.signal }));
    await new Promise((res) => setTimeout(res, 300));
    expect(await runEngine(deps(), req(v, { mode: "ok" }))).toEqual({ ok: false, limit: false, message: "Another engine run of this video is still going." });
    ac.abort(new Error("stop"));
    await first;
  }, 20_000);

  it("a run left marked running by a crashed try is closed, and the step runs again", async () => {
    // the database dropped after Claude finished, so the run was never ended; the retry of the step must not be blocked
    const v = await video();
    await db.pool.query("insert into engine_runs (video_id, stage_run_id, kind) values ($1, $2, 'build')", [v, STAGE]);
    const r = await runEngine(deps(), req(v, { mode: "ok" }));
    expect(r.ok).toBe(true);
    const rows = (await db.pool.query("select status, error from engine_runs where video_id = $1 order by started_at", [v])).rows;
    expect(rows).toEqual([
      { status: "killed", error: "An earlier try of this step stopped without finishing; the step ran again." },
      { status: "succeeded", error: null },
    ]);
  }, 20_000);

  it("registers Claude with the identity the orphan sweep checks, and unregisters it at the end", async () => {
    const v = await video();
    const reg: Array<{ pid: number; startedAtEpoch: number; commandLabel: string; argsSha256: string }> = [];
    const unreg: Array<[number, number]> = [];
    const registry = { register: async (r: (typeof reg)[number]) => void reg.push(r), unregister: async (pid: number, at: number) => void unreg.push([pid, at]) };
    const ac = new AbortController();
    setTimeout(() => ac.abort(new Error("stop")), 1500);
    await runEngine(deps({ registry }), req(v, { mode: "hang" }, { signal: ac.signal }));
    expect(reg).toHaveLength(1);
    expect(reg[0]!.argsSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(reg[0]!.commandLabel).toBe("node"); // the fake runs under node; the real one is "claude"
    expect(unreg).toEqual([[reg[0]!.pid, reg[0]!.startedAtEpoch]]);
  }, 20_000);

  it("worker_restart_leaves_run_killed", async () => {
    const v = await video();
    await db.pool.query("insert into engine_runs (video_id, stage_run_id, kind) values ($1, $2, 'build')", [v, STAGE]);
    expect(await killStaleEngineRuns(db.pool)).toBe(1);
    expect(await row(v)).toMatchObject({ status: "killed", error: "The worker restarted during this run." });
  });
});

describe("a session Claude no longer has", () => {
  it("is told apart from other failures, so the film can start a new one", async () => {
    const v = await video();
    const session = { id: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e95", resume: true };
    const r = await runEngine(deps(), req(v, { mode: "nosession" }, { kind: "film", session, keepWork: true }));
    expect(r).toMatchObject({ ok: false, limit: false, noSession: true, message: "Claude had not saved this film's session. Press Run again to start a new one." });
    expect(await row(v)).toMatchObject({ status: "failed" });
  });
});
