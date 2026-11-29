import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startReconcileLoop } from "@/worker/reconcile-loop";
import { createStageDispatcher } from "@/worker/handlers";
import { startWorker } from "@/worker";
import type { StageContext } from "@/server/core/stage-handler";
import type { StageJob } from "@/server/core/stage-runner";
import type { StageQueue } from "@/server/queue/job-queue";
import { buildEngineConfig } from "@/server/core/engine-config";
import type { WorkerOptions } from "@/worker/runtime";

const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
afterEach(() => vi.useRealTimers());

describe("worker runtime", () => {
  it("reconcile_loop_runs_on_start_and_does_not_overlap_itself", async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const run = vi.fn(() => new Promise<void>((r) => { release = r; }));
    const loop = startReconcileLoop({ run, intervalMs: 15_000, log: vi.fn() });
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(run).toHaveBeenCalledTimes(1);
    release(); await tick();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(run).toHaveBeenCalledTimes(2);
    const stopped = loop.stop(); release(); await stopped;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("job_for_unknown_stage_name_fails_cleanly", async () => {
    const dispatch = createStageDispatcher({}, 1);
    const ctx = { stage: { name: "__proto__" }, signal: new AbortController().signal } as StageContext;
    await expect(dispatch(ctx)).rejects.toThrow("unknown stage");
    ctx.stage.name = "draft";
    await expect(dispatch(ctx)).rejects.toThrow("missing stage handler");
  });

  it("render_semaphore_serialises_render_stages", async () => {
    let active = 0; let peak = 0;
    const releases: Array<() => void> = [];
    const render = vi.fn(async () => {
      peak = Math.max(peak, ++active);
      await new Promise<void>((r) => releases.push(r));
      active--; return {};
    });
    const dispatch = createStageDispatcher({ render }, 1);
    const ctx = { stage: { name: "render" }, signal: new AbortController().signal } as StageContext;
    const a = dispatch(ctx); const b = dispatch(ctx);
    await tick(); expect(render).toHaveBeenCalledTimes(1);
    releases.shift()!(); await tick(); expect(render).toHaveBeenCalledTimes(2);
    releases.shift()!(); await Promise.all([a, b]); expect(peak).toBe(1);
  });

  it("worker_starts_stops_and_logs_without_redis_when_redis_is_down", async () => {
    vi.useFakeTimers();
    const log = vi.fn(); const connect = vi.fn().mockRejectedValue(new Error("offline"));
    const end = vi.fn().mockResolvedValue(undefined);
    const worker = startWorker({
      pool: { end } as unknown as WorkerOptions["pool"], redisUrl: "redis://127.0.0.1:1", log,
      hooks: {
        sweepOrphans: async () => 0, holdWorkerLock: async () => ({ release: async () => {} }), createChildRegistry: () => ({}) as never,
        connectQueue: connect,
        loadSettings: async () => ({ config: (await import("@/server/core/engine-config")).buildEngineConfig(new Map()), concurrentJobs: 2, concurrentRenders: 1 }),
        checkVault: async () => "missing_key",
      }, retryMs: 100,
    });
    await worker.ready; expect(log).toHaveBeenCalledWith("waiting for Redis");
    await vi.advanceTimersByTimeAsync(300);
    expect(connect.mock.calls.length).toBeGreaterThan(1);
    await worker.stop(); expect(end).toHaveBeenCalledTimes(1);
    const n = connect.mock.calls.length; await vi.advanceTimersByTimeAsync(300);
    expect(connect).toHaveBeenCalledTimes(n);
    expect(log).toHaveBeenLastCalledWith("worker stopped");
  });

  it("boot_sweeps_leftover_render_containers_after_the_orphan_sweep_and_lock", async () => {
    vi.useFakeTimers();
    const order: string[] = [];
    const log = vi.fn();
    const worker = startWorker({
      pool: { end: vi.fn().mockResolvedValue(undefined) } as unknown as WorkerOptions["pool"], redisUrl: "redis://127.0.0.1:1", log,
      hooks: {
        sweepOrphans: async () => (order.push("orphans"), 0), holdWorkerLock: async () => (order.push("lock"), { release: async () => {} }), createChildRegistry: () => ({}) as never,
        sweepRenderContainers: async () => (order.push("containers"), 2),
        connectQueue: vi.fn().mockRejectedValue(new Error("offline")),
        loadSettings: async () => ({ config: (await import("@/server/core/engine-config")).buildEngineConfig(new Map()), concurrentJobs: 2, concurrentRenders: 1 }),
        checkVault: async () => "missing_key",
      }, retryMs: 100,
    });
    await worker.ready;
    expect(order).toEqual(["orphans", "lock", "containers"]);
    expect(log).toHaveBeenCalledWith("removed 2 leftover render container(s)");
    await worker.stop();
  });

  it("shutdown_aborts_and_bounds_drain_before_closing_resources", async () => {
    vi.useFakeTimers();
    const pause = vi.fn().mockResolvedValue(undefined);
    const closeConsumer = vi.fn().mockResolvedValue(undefined);
    const closeQueue = vi.fn().mockResolvedValue(undefined);
    const end = vi.fn().mockResolvedValue(undefined);
    let processor!: (job: StageJob, id: string) => Promise<void>;
    let signal!: AbortSignal;
    const queue = {
      startWorker: (handler: typeof processor) => { processor = handler; return { pause, close: closeConsumer }; },
      close: closeQueue,
    } as unknown as StageQueue;
    const worker = startWorker({
      pool: { end } as unknown as WorkerOptions["pool"], redisUrl: "redis://unused", log: vi.fn(), shutdownTimeoutMs: 100, handlers: { render: async () => ({}) },
      hooks: {
        sweepOrphans: async () => 0, holdWorkerLock: async () => ({ release: async () => {} }), createChildRegistry: () => ({}) as never,
        connectQueue: async () => queue,
        loadSettings: async () => ({ config: buildEngineConfig(new Map()), concurrentJobs: 2, concurrentRenders: 1 }),
        checkVault: async () => "missing_key", reconcile: async () => {}, advanceAll: async () => {},
        markStalled: async () => {}, prune: async () => {},
        runStage: async (_db, deps) => { signal = deps.shutdownSignal!; return new Promise(() => {}); },
      },
    });
    await worker.ready;
    void processor({ stageRunId: "stage", inputHash: "h1" }, "job");
    await vi.advanceTimersByTimeAsync(0); // the job reads the current settings before it starts the step
    const stopped = worker.stop(); expect(worker.stop()).toBe(stopped);
    expect(pause).toHaveBeenCalledTimes(1); expect(signal.aborted).toBe(false); // graceful first
    await vi.advanceTimersByTimeAsync(50); expect(signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(49); expect(closeConsumer).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1); await stopped;
    expect(closeConsumer).toHaveBeenCalledWith(true); expect(closeQueue).toHaveBeenCalledWith(true);
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("each_job_reads_the_settings_as_they_are_now", async () => {
    // a switch the owner flips while the worker runs (engine.enabled) must reach the next step without a restart
    let processor!: (job: StageJob, id: string) => Promise<void>;
    const queue = { startWorker: (h: typeof processor) => { processor = h; return { pause: async () => {}, close: async () => {} }; }, close: async () => {} } as unknown as StageQueue;
    let enabled = false;
    const seen: boolean[] = [];
    const worker = startWorker({
      pool: { end: async () => {} } as unknown as WorkerOptions["pool"], redisUrl: "redis://unused", log: vi.fn(), shutdownTimeoutMs: 100, handlers: { render: async () => ({}) },
      hooks: {
        sweepOrphans: async () => 0, holdWorkerLock: async () => ({ release: async () => {} }), createChildRegistry: () => ({}) as never,
        connectQueue: async () => queue,
        loadSettings: async () => ({ config: buildEngineConfig(new Map<string, unknown>([["engine.enabled", enabled]])), concurrentJobs: 2, concurrentRenders: 1 }),
        checkVault: async () => "missing_key", reconcile: async () => {}, advanceAll: async () => {},
        markStalled: async () => {}, prune: async () => {},
        runStage: async (_db, deps) => { seen.push(deps.config!.engine.enabled); return { kind: "noop" } as never; },
      },
    });
    await worker.ready;
    await processor({ stageRunId: "s1", inputHash: "h1" }, "j1");
    enabled = true;
    await processor({ stageRunId: "s2", inputHash: "h2" }, "j2");
    expect(seen).toEqual([false, true]);
    await worker.stop();
  });

  it("teardown_gets_its_own_fresh_timeout_after_a_slow_drain", async () => {
    vi.useFakeTimers();
    const end = vi.fn(() => new Promise<void>(() => {}));
    let processor!: (job: StageJob, id: string) => Promise<void>;
    const queue = { startWorker: (h: typeof processor) => { processor = h; return { pause: async () => {}, close: async () => {} }; }, close: async () => {}, disconnect: async () => {} } as unknown as StageQueue;
    const log = vi.fn();
    const worker = startWorker({
      pool: { end } as unknown as WorkerOptions["pool"], redisUrl: "redis://unused", log, shutdownTimeoutMs: 100, handlers: { render: async () => ({}) },
      hooks: {
        sweepOrphans: async () => 0, holdWorkerLock: async () => ({ release: async () => {} }), createChildRegistry: () => ({}) as never,
        connectQueue: async () => queue,
        loadSettings: async () => ({ config: buildEngineConfig(new Map()), concurrentJobs: 2, concurrentRenders: 1 }),
        checkVault: async () => "ok", reconcile: async () => {}, advanceAll: async () => {}, markStalled: async () => {},
        runStage: async () => new Promise(() => {}),
      },
    });
    await worker.ready; void processor({ stageRunId: "s", inputHash: "h" }, "j");
    const stopped = worker.stop(); let done = false; void stopped.then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(100); // drain limit (50 graceful + 50 after abort) hit, teardown started and still blocked
    expect(end).toHaveBeenCalledTimes(1); expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(100); await stopped; // teardown's own 100 ms
    expect(done).toBe(true);
  });

  it("a_stage_that_crashes_with_an_unknown_error_logs_a_redacted_reason_and_still_rethrows", async () => {
    let processor!: (job: StageJob, id: string) => Promise<void>;
    const queue = { startWorker: (h: typeof processor) => { processor = h; return { pause: async () => {}, close: async () => {} }; }, close: async () => {} } as unknown as StageQueue;
    const log = vi.fn();
    const worker = startWorker({
      pool: { end: vi.fn().mockResolvedValue(undefined) } as unknown as WorkerOptions["pool"], redisUrl: "redis://unused", log, handlers: { render: async () => ({}) },
      hooks: {
        sweepOrphans: async () => 0, holdWorkerLock: async () => ({ release: async () => {} }), createChildRegistry: () => ({}) as never,
        connectQueue: async () => queue,
        loadSettings: async () => ({ config: buildEngineConfig(new Map()), concurrentJobs: 2, concurrentRenders: 1 }),
        checkVault: async () => "ok", reconcile: async () => {}, advanceAll: async () => {}, markStalled: async () => {},
        runStage: async () => { throw new RangeError("budgetScopes must be non-empty; key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123"); },
      },
    });
    await worker.ready;
    await expect(processor({ stageRunId: "stage-9", inputHash: "h" }, "j")).rejects.toThrow(RangeError);
    const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes("crashed"));
    expect(line).toContain("stage-9");
    expect(line).toContain("RangeError: budgetScopes must be non-empty");
    expect(line).not.toContain("abcdefghijklmnop");
    await worker.stop();
  });

  it("database_maintenance_runs_immediately_and_each_tick_while_redis_is_down", async () => {
    vi.useFakeTimers();
    const markStalled = vi.fn().mockResolvedValue([]); const prune = vi.fn().mockResolvedValue(undefined);
    const reconcile = vi.fn(); const advanceAll = vi.fn();
    const worker = startWorker({
      pool: { end: vi.fn().mockResolvedValue(undefined) } as unknown as WorkerOptions["pool"], redisUrl: "redis://unused", log: vi.fn(),
      intervalMs: 100, retryMs: 100,
      hooks: {
        sweepOrphans: async () => 0, holdWorkerLock: async () => ({ release: async () => {} }), createChildRegistry: () => ({}) as never,
        loadSettings: async () => ({ config: buildEngineConfig(new Map()), concurrentJobs: 2, concurrentRenders: 1 }),
        checkVault: async () => "missing_key", connectQueue: async () => { throw new Error("offline"); },
        markStalled, prune, reconcile, advanceAll,
        sweepLostAttempts: async () => 0, // default hook does real readdir I/O the fake clock cannot wait for; a slow one made single-flight skip ticks
      },
    });
    await worker.ready; expect(markStalled).toHaveBeenCalledTimes(1); expect(prune).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(400);
    expect(markStalled.mock.calls.length).toBeGreaterThan(3); expect(prune.mock.calls.length).toBeGreaterThan(3);
    expect(reconcile).not.toHaveBeenCalled(); expect(advanceAll).not.toHaveBeenCalled(); await worker.stop();
  });

  it("shutdown_deadline_bounds_blocked_teardown_and_cleanup_failures_are_independent", async () => {
    vi.useFakeTimers();
    const closeConsumer = vi.fn().mockRejectedValue(new Error("close failed"));
    const closeQueue = vi.fn(() => new Promise<void>(() => {}));
    const end = vi.fn(() => new Promise<void>(() => {}));
    const queue = { startWorker: () => ({ pause: async () => {}, close: closeConsumer }), close: closeQueue } as unknown as StageQueue;
    const worker = startWorker({
      pool: { end } as unknown as WorkerOptions["pool"], redisUrl: "redis://unused", log: vi.fn(), shutdownTimeoutMs: 100, handlers: { render: async () => ({}) },
      hooks: {
        sweepOrphans: async () => 0, holdWorkerLock: async () => ({ release: async () => {} }), createChildRegistry: () => ({}) as never,
        connectQueue: async () => queue,
        loadSettings: async () => ({ config: buildEngineConfig(new Map()), concurrentJobs: 2, concurrentRenders: 1 }),
        checkVault: async () => "missing_key", reconcile: async () => {}, advanceAll: async () => {}, markStalled: async () => {},
      },
    });
    await worker.ready;
    const stopped = worker.stop();
    // Observe a rejection immediately so RED does not create an unhandled rejection.
    const result = stopped.then(() => "stopped", () => "rejected");
    await vi.advanceTimersByTimeAsync(100);
    expect(await Promise.race([result, Promise.resolve("still pending")])).toBe("stopped");
    expect(closeConsumer).toHaveBeenCalledTimes(1); expect(closeQueue).toHaveBeenCalledTimes(1); expect(end).toHaveBeenCalledTimes(1);
  });

  it("maintenance_failure_logs_the_real_error_and_never_says_reconcile_ok", async () => {
    const log = vi.fn();
    const worker = startWorker({
      pool: { end: vi.fn().mockResolvedValue(undefined) } as unknown as WorkerOptions["pool"], redisUrl: "redis://x", log, intervalMs: 1_000_000,
      handlers: { render: async () => ({}) },
      hooks: {
        sweepOrphans: async () => 0, holdWorkerLock: async () => ({ release: async () => {} }), createChildRegistry: () => ({}) as never,
        connectQueue: async () => ({ startWorker: () => ({ close: async () => {} }), liveJobIds: async () => new Set<string>(), close: async () => {} }) as unknown as StageQueue,
        loadSettings: async () => ({ config: buildEngineConfig(new Map()), concurrentJobs: 1, concurrentRenders: 1 }),
        checkVault: async () => "ok",
        reconcile: async () => ({}), advanceAll: async () => {},
        markStalled: async () => { throw new Error("stalled-boom"); },
      },
    });
    await worker.ready; await tick();
    expect(log.mock.calls.map((c) => c[0]).join("\n")).toContain("stalled-boom");
    expect(log).not.toHaveBeenCalledWith("reconcile ok");
    expect(log).not.toHaveBeenCalledWith("waiting for Redis");
    await worker.stop();
  });

  it("boot_sweeps_orphans_before_taking_the_worker_lock_and_hands_handlers_the_registry", async () => {
    const calls: string[] = []; const registry = { tag: "reg" } as never; let seen: unknown;
    const release = vi.fn(async () => { calls.push("release"); });
    const end = vi.fn(async () => { calls.push("end"); });
    const worker = startWorker({
      pool: { end } as unknown as WorkerOptions["pool"], redisUrl: "redis://x", log: vi.fn(), workerId: "w1",
      handlers: (env) => { seen = env.childRegistry; return { render: async () => ({}) }; },
      hooks: {
        sweepOrphans: async (_p, id) => { calls.push(`sweep ${id}`); return 0; },
        holdWorkerLock: async (_p, id) => { calls.push(`lock ${id}`); return { release }; },
        createChildRegistry: () => registry,
        connectQueue: async () => { throw new Error("offline"); },
        loadSettings: async () => ({ config: buildEngineConfig(new Map()), concurrentJobs: 1, concurrentRenders: 1 }),
        checkVault: async () => "ok", markStalled: async () => {},
      },
    });
    await worker.ready; await worker.stop();
    expect(calls).toEqual(["sweep w1", "lock w1", "release", "end"]);
    expect(seen).toBe(registry);
  });

  it("a_second_worker_with_the_same_id_refuses_to_start", async () => {
    const worker = startWorker({
      pool: { end: async () => {} } as unknown as WorkerOptions["pool"], redisUrl: "redis://x", log: vi.fn(),
      hooks: {
        sweepOrphans: async () => 0, holdWorkerLock: async () => { throw new Error("Another worker is already running with id w."); },
        loadSettings: async () => ({ config: buildEngineConfig(new Map()), concurrentJobs: 1, concurrentRenders: 1 }),
        checkVault: async () => "ok",
      },
    });
    await expect(worker.ready).rejects.toThrow(/already running/);
    await worker.stop();
  });

  it("env_file_missing_gives_a_plain_error", () => {
    const env = { ...process.env }; delete env.DATABASE_URL; delete env.REDIS_URL;
    const result = spawnSync(process.execPath, ["--import", "tsx", "src/worker/index.ts"], { env, encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("DATABASE_URL is not set");
    expect(result.stderr).toContain(".env.local");
    expect(result.stderr).not.toContain("at main");
  }, 30_000); // a new process loads the whole worker through tsx: about 0.5 s on a Mac, over 5 s on a CI runner. This checks the message, not the speed
});
