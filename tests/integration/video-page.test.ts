import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "@/server/core/content-hash";
import { uuidv7 } from "@/server/core/ids";
import type { StageName } from "@/server/core/pipeline-plan";
import { approvalReaders } from "@/server/db/approval-readers";
import { wantedHashLocked } from "@/server/db/pipeline";
import { forceRerunStageById, rerunStageById } from "@/server/db/video-page-actions";
import { cancelVideoById } from "@/server/db/queue-actions";
import { loadVideoPage, stageEstimates } from "@/server/db/video-page";
import { addContent, createVideoRow } from "@/server/db/videos";
import { withTestDb, type TestDb } from "../support/db";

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

const SESSION = "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91";
const actor = { kind: "session", sessionId: SESSION } as const;
const queued: string[] = [];
const queue = { enqueue: async (id: string, fence: number, seq: number) => (queued.push(id), `stage.${id}.${fence}.${seq}`) };
const mk = (topic = "t") => createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic });
let n = 0;
const run = async (videoId: string, name: string, status: string, seconds = 10) => {
  const id = `0190f3a2-7c1e-7a55-9d3b-${(0x4000 + n++).toString(16).padStart(12, "0")}`;
  await db.pool.query(
    "insert into stage_runs (id, video_id, name, status, input_hash, created_at, updated_at) values ($1,$2,$3,$4,$6, now() - ($5 * interval '1 second'), now())",
    [id, videoId, name, status, seconds, `h${n}`],
  );
  return id;
};

describe("script type suggestion", () => {
  it("shows_the_engines_suggestion_only_from_a_finished_draft_and_never_changes_the_type", async () => {
    const v = await mk("suggest");
    expect((await loadVideoPage(db.pool, v.id))!.scriptSuggestion).toBeNull();
    const id = await run(v.id, "draft", "succeeded");
    await db.pool.query("update stage_runs set result = $2::jsonb where id = $1", [id, JSON.stringify({ suggestedKind: "tsx", suggestedReason: "Objects and diagrams explain it best." })]);
    const p = (await loadVideoPage(db.pool, v.id))!;
    expect(p.scriptSuggestion).toEqual({ kind: "tsx", name: "Custom animation", reason: "Objects and diagrams explain it best." });
    expect(p.head.kind).toBe("mango"); // a suggestion only
    await db.pool.query("update stage_runs set status = 'failed' where id = $1", [id]);
    expect((await loadVideoPage(db.pool, v.id))!.scriptSuggestion).toBeNull();
  });
});

describe("loadVideoPage", () => {
  it("returns null for an unknown video and honest empties for a new one", async () => {
    expect(await loadVideoPage(db.pool, "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4eff")).toBeNull();
    const v = await mk("fresh");
    const p = (await loadVideoPage(db.pool, v.id))!;
    expect(p.head.topic).toBe("fresh");
    expect(p.script).toBeNull();
    expect(p.qa).toBeNull();
    expect(p.log).toEqual([]);
    expect(p.spend.totalMicroUsd).toBe(0);
    expect(p.stages.every((s) => s.state === "pending")).toBe(true);
  });

  it("shows script, beats, cost plan and spend for a seeded video", async () => {
    const v = await mk("seeded");
    await addContent(db.pool, v.id, "script", { body: { title: "T", narration: "n", beats: [{ id: "a" }], evidence: [] }, sha256: sha256Hex("s") });
    await addContent(db.pool, v.id, "beats", { body: { beats: [{ id: "a", text: "x" }] }, sha256: sha256Hex("b") });
    await addContent(db.pool, v.id, "cost_plan", { body: { items: [{ kind: "image", provider: "p", quoteMicroUsd: 2_000_000 }], quote: { micro_usd: "2000000" } }, sha256: sha256Hex("c") });
    const sr = await run(v.id, "render", "succeeded");
    await db.pool.query("insert into spend_intents (id, stage_run_id, step_index, tool_call_index, call_key, status, actual_micro_usd) values ('0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e11',$1,0,0,'k','done',1500000)", [sr]);
    const p = (await loadVideoPage(db.pool, v.id))!;
    expect(p.script).toMatchObject({ approved: false, version: 1 });
    expect(p.costPlanTotalMicroUsd).toBe(2_000_000);
    expect(p.spend.totalMicroUsd).toBe(1_500_000);
    expect(p.spend.rows).toEqual([{ stage: "render", spentMicroUsd: 1_500_000, heldMicroUsd: 0 }]);
    expect(p.stages.find((s) => s.stage === "render")!.state).toBe("done");
  });
});

describe("stageEstimates", () => {
  it("is null under 3 samples and the median from 3", async () => {
    const v = await mk();
    await run(v.id, "render", "succeeded", 10);
    await run(v.id, "render", "succeeded", 30);
    expect((await stageEstimates(db.pool)).render).toBeNull();
    await run(v.id, "render", "succeeded", 20);
    const e = (await stageEstimates(db.pool)).render!;
    expect(e / 1000).toBeGreaterThan(19);
    expect(e / 1000).toBeLessThan(21);
  });
});

describe("rerunStageById / cancel", () => {
  it("refuses a non-session actor and unknown stages", async () => {
    const v = await mk();
    expect((await rerunStageById(db.pool, queue, { kind: "system" } as never, v.id, "draft")).ok).toBe(false);
    expect((await rerunStageById(db.pool, queue, actor, v.id, "bogus")).ok).toBe(false);
    expect((await cancelVideoById(db.pool, { kind: "system" } as never, v.id)).ok).toBe(false);
    expect((await db.pool.query("select status from videos where id=$1", [v.id])).rows[0].status).not.toBe("cancelled");
  });

  it("queues a failed draft again and audits it", async () => {
    const v = await mk();
    await run(v.id, "draft", "failed");
    const r = await rerunStageById(db.pool, queue, actor, v.id, "draft");
    expect(r.ok).toBe(true);
    expect((await db.pool.query("select count(*)::int as n from stage_runs where video_id=$1 and name='draft' and status='queued'", [v.id])).rows[0].n).toBe(1);
    expect((await db.pool.query("select count(*)::int as n from audit_log where event='stage.rerun_requested'")).rows[0].n).toBe(1);
    expect(queued.length).toBe(1);
  });

  it("cancels the video", async () => {
    const v = await mk();
    expect((await cancelVideoById(db.pool, actor, v.id)).ok).toBe(true);
    expect((await db.pool.query("select status from videos where id=$1", [v.id])).rows[0].status).toBe("cancelled");
  });
});

describe("forceRerunStageById", () => {
  // Seeds runs with the real expected hashes (so the pipeline counts them as settled). `over` sets a different status per step.
  const seed = async (v: { id: string }, names = ["draft", "render", "qa"], over: Record<string, string> = {}) => {
    for (const name of names) {
      const c = await db.pool.connect();
      let hash: string | null;
      try {
        hash = await wantedHashLocked(c, v.id, name as StageName, approvalReaders);
      } finally {
        c.release();
      }
      expect(hash).not.toBeNull();
      await db.pool.query("insert into stage_runs (id, video_id, name, status, input_hash) values ($1,$2,$3,'succeeded',$4)", [uuidv7(), v.id, name, hash]);
    }
    for (const [name, status] of Object.entries(over)) await db.pool.query("update stage_runs set status = $3 where video_id = $1 and name = $2", [v.id, name, status]);
  };
  const count = async (id: string, name: string) => (await db.pool.query("select count(*)::int as n from stage_runs where video_id=$1 and name=$2", [id, name])).rows[0].n as number;
  const nonces = async (id: string) => (await db.pool.query("select stage_nonces from videos where id=$1", [id])).rows[0].stage_nonces;

  it("re-runs a finished check with a new hash, audits it, and refuses a double click", async () => {
    const v = await mk();
    await seed(v);
    const before = (await db.pool.query("select input_hash from stage_runs where video_id=$1 and name='qa'", [v.id])).rows[0].input_hash;
    const r = await forceRerunStageById(db.pool, queue, actor, v.id, "qa");
    expect(r.ok).toBe(true);
    const rows = (await db.pool.query("select input_hash, status from stage_runs where video_id=$1 and name='qa' order by created_at, id", [v.id])).rows;
    expect(rows.map((x) => x.status)).toEqual(["succeeded", "queued"]);
    expect(rows[1].input_hash).not.toBe(before);
    expect((await db.pool.query("select count(*)::int as n from audit_log where event='stage.force_rerun_requested'")).rows[0].n).toBe(1);
    const again = await forceRerunStageById(db.pool, queue, actor, v.id, "qa");
    expect(again.ok).toBe(false);
    expect(await count(v.id, "qa")).toBe(2);
  });
  it("refuses the paid film steps and unknown steps", async () => {
    const v = await mk();
    await seed(v);
    for (const st of ["draft", "render", "look", "build", "tts"]) expect((await forceRerunStageById(db.pool, queue, actor, v.id, st)).ok).toBe(false);
    expect(await count(v.id, "render")).toBe(1);
    expect(await nonces(v.id)).toEqual({});
  });
  it("refuses while any step is active", async () => {
    const v = await mk();
    await seed(v);
    await run(v.id, "seo", "running");
    expect((await forceRerunStageById(db.pool, queue, actor, v.id, "qa")).ok).toBe(false);
    expect(await count(v.id, "qa")).toBe(1);
    expect(await nonces(v.id)).toEqual({});
  });
  it("refuses while an earlier step is failed or out of date", async () => {
    const v = await mk();
    await seed(v, ["draft", "render", "qa"], { render: "failed" });
    const f = await forceRerunStageById(db.pool, queue, actor, v.id, "qa");
    expect(f.ok).toBe(false);
    expect(f.message).toMatch(/settle/);
    const w = await mk("other");
    await seed(w);
    await addContent(db.pool, w.id, "beats", { body: { beats: [] }, sha256: sha256Hex("new") }); // render's input changed: render is stale
    expect((await forceRerunStageById(db.pool, queue, actor, w.id, "qa")).ok).toBe(false);
    expect(await nonces(v.id)).toEqual({});
    expect(await nonces(w.id)).toEqual({});
  });
  it("refuses once an upload exists, but not after a failed one", async () => {
    const v = await mk();
    await seed(v);
    await db.pool.query("insert into uploads (id, video_id, status, approval_hash, file_sha) values ($1,$2,'upload_failed','a','b')", [uuidv7(), v.id]);
    const ok = await forceRerunStageById(db.pool, queue, actor, v.id, "qa");
    expect(ok.ok).toBe(true);
    const w = await mk("up");
    await seed(w);
    await db.pool.query("insert into uploads (id, video_id, status, approval_hash, file_sha) values ($1,$2,'publish_approved','a','b')", [uuidv7(), w.id]);
    const r = await forceRerunStageById(db.pool, queue, actor, w.id, "qa");
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/uploaded/);
    expect(await nonces(w.id)).toEqual({});
  });
  it("refuses a video that is no longer live, and a non-session actor", async () => {
    const v = await mk();
    await seed(v);
    expect((await forceRerunStageById(db.pool, queue, { kind: "system" } as never, v.id, "qa")).ok).toBe(false);
    await db.pool.query("update videos set status='cancelled' where id=$1", [v.id]);
    expect((await forceRerunStageById(db.pool, queue, actor, v.id, "qa")).ok).toBe(false);
    expect(await count(v.id, "qa")).toBe(1);
    expect(await nonces(v.id)).toEqual({});
  });

  it("engine_usage_section_has_a_row_per_run_and_a_total", async () => {
    const v = await mk("usage");
    const stage = await run(v.id, "render", "succeeded");
    const startRun = async (status: string, o: { model: string | null; out: number }) => {
      await db.pool.query(
        `insert into engine_runs (video_id, stage_run_id, kind, status, ended_at, model, turns, input_tokens, output_tokens, cache_read_tokens, cost_usd_equiv, duration_ms, tool_calls, started_at)
         values ($1, $2, 'build', $3, now(), $4, 10, 100, $5, 4000, 1.5, 60000, '{"preview_frames": 3}'::jsonb, now() - interval '1 hour' * $6)`,
        [v.id, stage, status, o.model, o.out, status === "succeeded" ? 1 : 2],
      );
    };
    await startRun("killed", { model: null, out: 500 });
    await startRun("succeeded", { model: "claude-sonnet-5", out: 2500 });
    const p = (await loadVideoPage(db.pool, v.id))!;
    expect(p.engineRuns.map((r) => [r.statusWord, r.model])).toEqual([["Stopped", "model not reported"], ["Succeeded", "claude-sonnet-5"]]); // oldest first
    expect(p.engineRuns[1]).toMatchObject({ stage: "render", turns: "10 turns", tokens: "output 2.5k, input 100, cache read 4.0k", tools: "preview_frames 3", duration: "1 min 0 s" });
    expect(p.engineRuns[1]!.apiEquivalent).toMatch(/^\$1\.50 \(₹/); // dollars first, rupees in brackets, as everywhere
    expect(p.engineTotals).toMatchObject({ runs: 2, turns: 20, models: ["claude-sonnet-5"], tokens: "output 3.0k, input 200, cache read 8.0k" });
    expect((await loadVideoPage(db.pool, (await mk("none")).id))!.engineRuns).toEqual([]);
  });
});
