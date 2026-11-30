import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SCHEDULER_DEFAULTS } from "@/server/core/scheduler";
import { recentRuns, runDueJobs } from "@/server/db/scheduler";
import { loadScheduler, saveSchedulerSettings } from "@/server/db/system-settings";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
const DUE = new Date("2026-11-07T06:00:00Z"); // 11:30 IST
const EARLY = new Date("2026-11-07T01:00:00Z"); // 06:30 IST

beforeAll(async () => { db = await withTestDb(); });
afterAll(async () => { await db.stop(); });
beforeEach(async () => {
  await db.ownerPool.query("truncate schedule_runs");
  await db.ownerPool.query("delete from settings where key = 'scheduler'");
  await db.ownerPool.query("truncate notifications cascade");
});

describe("runDueJobs", () => {
  it("runs_analytics_once_per_day_even_when_asked_twice", async () => {
    let n = 0;
    const runners = { analytics: async () => { n++; return "pulled 2"; } };
    expect(await runDueJobs(db.pool, runners, undefined, DUE)).toEqual(["analytics"]);
    expect(await runDueJobs(db.pool, runners, undefined, DUE)).toEqual([]);
    expect(n).toBe(1);
    expect(await recentRuns(db.pool)).toMatchObject([{ job: "analytics", runKey: "2026-11-07", status: "ok", message: "pulled 2" }]);
  });
  it("does_nothing_before_09_00_ist", async () => {
    expect(await runDueJobs(db.pool, { analytics: async () => undefined }, undefined, EARLY)).toEqual([]);
  });
  it("a_failed_run_is_logged_not_retried_that_day_and_sends_run_failed", async () => {
    let n = 0;
    const runners = { analytics: async () => { n++; throw new Error("secret-ish provider text"); } };
    await runDueJobs(db.pool, runners, undefined, DUE);
    await runDueJobs(db.pool, runners, undefined, DUE);
    expect(n).toBe(1);
    const [r] = await recentRuns(db.pool);
    expect(r).toMatchObject({ status: "failed" });
    expect(r!.message).not.toContain("secret-ish");
    const { rows } = await db.ownerPool.query("select event from notifications where event = 'run_failed'");
    expect(rows).toHaveLength(1);
  });
  it("runs_competitors_once_per_day_after_09_30_ist_and_not_when_the_setting_is_off", async () => {
    let n = 0;
    const runners = { competitors: async () => { n++; return "1 suggestion"; } };
    expect(await runDueJobs(db.pool, runners, undefined, new Date("2026-11-07T03:59:00Z"))).toEqual([]); // 09:29 IST
    expect(await runDueJobs(db.pool, runners, undefined, DUE)).toEqual(["competitors"]);
    expect(await runDueJobs(db.pool, runners, undefined, DUE)).toEqual([]);
    expect(n).toBe(1);
    expect(await recentRuns(db.pool)).toMatchObject([{ job: "competitors", status: "ok", message: "1 suggestion" }]);
    await db.ownerPool.query("truncate schedule_runs");
    await saveSchedulerSettings(db.pool, { ...SCHEDULER_DEFAULTS, competitors: false });
    expect(await runDueJobs(db.pool, runners, undefined, DUE)).toEqual([]);
  });
  it("a_failed_competitors_run_sends_run_failed", async () => {
    await runDueJobs(db.pool, { competitors: async () => { throw new Error("quota text"); } }, undefined, DUE);
    const { rows } = await db.ownerPool.query("select event from notifications where event = 'run_failed'");
    expect(rows).toHaveLength(1);
  });
  it("analytics_switched_off_runs_nothing", async () => {
    await saveSchedulerSettings(db.pool, { ...SCHEDULER_DEFAULTS, analytics: false });
    expect(await runDueJobs(db.pool, { analytics: async () => undefined }, undefined, DUE)).toEqual([]);
  });
});

describe("saveSchedulerSettings", () => {
  it("defaults_when_nothing_saved", async () => {
    expect(await loadScheduler(db.pool)).toEqual(SCHEDULER_DEFAULTS);
  });
  it("saves_and_audits", async () => {
    expect((await saveSchedulerSettings(db.pool, { ...SCHEDULER_DEFAULTS, weekly_hour: 4 })).ok).toBe(true);
    expect(await loadScheduler(db.pool)).toMatchObject({ weekly_hour: 4 });
    const { rows } = await db.ownerPool.query("select 1 from audit_log where event = 'setting.changed' and detail->>'setting' = 'scheduler'");
    expect(rows.length).toBeGreaterThan(0);
  });
  it("rejects_out_of_range_values", async () => {
    expect((await saveSchedulerSettings(db.pool, { ...SCHEDULER_DEFAULTS, weekly_hour: 25 })).ok).toBe(false);
  });
});
