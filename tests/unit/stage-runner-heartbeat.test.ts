import { describe, expect, it } from "vitest";
import { KnownFailure, type PaidCallPorts } from "@/server/core/paid-call";
import { runStageWith, type StageClaim, type StageRunnerDeps, type StageRunnerPorts } from "@/server/core/stage-runner";

const claim: StageClaim = { stageRunId: "s1", fence: 1, workerId: "w", leaseUntil: new Date(), jobId: "j" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Heartbeat fires every ttl/3 = 10 ms. The terminal port (commit / fail) is slow; every heartbeat that starts
// once the attempt has finished its work must be zero, or a finished attempt keeps extending a lease.
function setup(terminalMs: number) {
  let finished = false;
  let heartbeatsAfterFinish = 0;
  let heartbeatsBefore = 0;
  const paid: PaidCallPorts = {
    reserve: async () => ({ kind: "new", intentId: "i1" }),
    settle: async () => {},
    failKnown: async () => {},
    markUnknown: async () => {},
    markStageNeedsDecision: async () => {},
    warn: () => {},
  };
  const ports: StageRunnerPorts = {
    paid,
    claim: async () => claim,
    heartbeat: async () => {
      if (finished) heartbeatsAfterFinish++;
      else heartbeatsBefore++;
      return true;
    },
    getStage: async () => ({ id: "s1", name: "script", inputHash: "h" }),
    commit: async () => {
      finished = true;
      await sleep(terminalMs);
      return true;
    },
    markNeedsDecision: async () => true,
    fail: async () => {
      finished = true;
      await sleep(terminalMs);
      return true;
    },
  };
  return { ports, counts: () => ({ heartbeatsAfterFinish, heartbeatsBefore }) };
}

const step = { stepIndex: 0, toolCallIndex: 0, reserveMicroUsd: 1, budgetScopes: ["g"], kind: "paid" as const };
const deps = (call: StageRunnerDeps["provider"]["call"]): StageRunnerDeps => ({
  provider: { call },
  ttlMs: 30,
  workerId: "w",
  stepsFor: () => [step],
});

describe("stage runner heartbeat", () => {
  it("heartbeat_after_attempt_finished_does_not_extend_lease (commit path)", async () => {
    const { ports, counts } = setup(120);
    const out = await runStageWith(ports, deps(async () => { await sleep(60); return { result: 1, actualMicroUsd: 1 }; }), { stageRunId: "s1", inputHash: "h" });
    expect(out.kind).toBe("committed");
    expect(counts().heartbeatsBefore).toBeGreaterThan(0); // it did beat while work ran
    expect(counts().heartbeatsAfterFinish).toBe(0);
  });

  it("heartbeat_after_attempt_finished_does_not_extend_lease (failure path)", async () => {
    const { ports, counts } = setup(120);
    const out = await runStageWith(ports, deps(async () => { await sleep(60); throw new KnownFailure("nope"); }), { stageRunId: "s1", inputHash: "h" });
    expect(out.kind).toBe("known_failure");
    expect(counts().heartbeatsAfterFinish).toBe(0);
  });
});

// A 3D film's render takes hours: it gets its own limit, and the heartbeat keeps its lease all that time.
describe("a 3D film's render limit", () => {
  const config = { timeoutStageS: 0.05, film3dRenderTimeoutS: 5, engine: { enabled: true, buildTimeoutS: 0 }, render: { timeoutS: 0 } } as unknown as StageRunnerDeps["config"];
  const run = async (film3d: boolean) => {
    const { ports, counts } = setup(0);
    const timedOut: string[] = [];
    const out = await runStageWith(
      { ...ports, getStage: async () => ({ id: "s1", name: "render", inputHash: "h", videoId: "v1" }), film3d: async (v) => film3d && v === "v1", timeOut: async (_c, why) => (timedOut.push(why), "failed" as const) },
      { provider: { call: async () => ({ result: 1, actualMicroUsd: 0 }) }, ttlMs: 30, workerId: "w", config, handler: async () => (await sleep(200), {}) },
      { stageRunId: "s1", inputHash: "h" },
    );
    return { out, timedOut, beats: counts().heartbeatsBefore };
  };

  it("lets a 3D render run past the stage limit, with the lease kept", async () => {
    const r = await run(true);
    expect(r.out.kind).toBe("committed");
    expect(r.beats).toBeGreaterThan(3);
  });

  it("keeps a web film's render on the old rule", async () => {
    expect((await run(false)).timedOut).toEqual(["stage_timeout"]);
  });
});
