import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadTargetSettings, saveTargetSettings } from "@/server/db/system-settings";
import { applyStartingTargets, loadTargets, removeTarget, saveTarget } from "@/server/db/targets";
import { ensureChannel } from "../support/channel-fixture";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
beforeAll(async () => { db = await withTestDb(); });
afterAll(async () => { await db.stop(); });
beforeEach(async () => {
  await db.reset();
  await db.ownerPool.query("truncate targets");
  await db.ownerPool.query("delete from settings where key in ('targets.rpm_usd')");
});

describe("targets", () => {
  it("saving_the_same_channel_and_metric_replaces_it", async () => {
    expect((await saveTarget(db.pool, { channelId: null, metric: "avg_view_pct", value: "70" })).ok).toBe(true);
    expect((await saveTarget(db.pool, { channelId: null, metric: "avg_view_pct", value: "75.5" })).ok).toBe(true);
    const v = await loadTargets(db.pool);
    expect(v.targets).toMatchObject([{ metric: "avg_view_pct", op: ">=", value: 75.5, status: "no_data", actual: null }]);
  });
  it.each([["views", "-1"], ["views", "abc"], ["views", "1e9"], ["nope", "5"]])("rejects_%s_%s", async (metric, value) => {
    expect((await saveTarget(db.pool, { channelId: null, metric, value })).ok).toBe(false);
  });
  it("starting_targets_add_only_the_missing_ones_and_never_touch_an_existing_value", async () => {
    await saveTarget(db.pool, { channelId: null, metric: "cost_per_short", value: "1" });
    expect((await applyStartingTargets(db.pool)).made).toEqual(["avg_view_pct"]);
    expect((await applyStartingTargets(db.pool)).made).toEqual([]);
    const byMetric = Object.fromEntries((await loadTargets(db.pool)).targets.map((t) => [t.metric, t.value]));
    expect(byMetric).toEqual({ avg_view_pct: 70, cost_per_short: 1 });
  });
  it("subscribers_per_week_uses_each_channels_newest_good_week", async () => {
    await ensureChannel(db.pool, "UCa");
    await ensureChannel(db.pool, "UCb");
    const row = (ch: string, day: string, g: number | null, l: number | null, err: string | null = null) =>
      db.pool.query("insert into channel_analytics (channel_id, day, start_day, end_day, subscribers_gained, subscribers_lost, error) values ($1, $2::date, $2::date - 8, $2::date - 2, $3, $4, $5)", [ch, day, g, l, err]);
    await row("UCa", "2026-11-01", 5, 0);
    await row("UCa", "2026-11-08", 30, 5);
    await row("UCa", "2026-11-09", null, null, "answered 500"); // a failed newer pull does not hide the good one
    await row("UCb", "2026-11-08", 10, 0);
    await saveTarget(db.pool, { channelId: null, metric: "subscribers_per_week", value: "40" });
    await saveTarget(db.pool, { channelId: "UCb", metric: "subscribers_per_week", value: "20" });
    const t = Object.fromEntries((await loadTargets(db.pool)).targets.map((x) => [x.channelId ?? "all", x]));
    expect(t.all).toMatchObject({ actual: 35, n: 2, status: "behind" });
    expect(t.UCb).toMatchObject({ actual: 10, n: 1, status: "behind" });
  });
  it("remove_deletes_the_target", async () => {
    await saveTarget(db.pool, { channelId: null, metric: "views", value: "1000" });
    const [t] = (await loadTargets(db.pool)).targets;
    expect((await removeTarget(db.pool, String(t!.id))).ok).toBe(true);
    expect((await loadTargets(db.pool)).targets).toEqual([]);
  });
});

describe("revenue rate", () => {
  it("defaults_to_zero", async () => {
    expect(await loadTargetSettings(db.pool)).toEqual({ rpmUsd: 0 });
  });
  it("rejects_bad_numbers_and_saves_good_ones", async () => {
    expect((await saveTargetSettings(db.pool, { rpmUsd: "-1" })).ok).toBe(false);
    expect((await saveTargetSettings(db.pool, { rpmUsd: "0.5" })).ok).toBe(true);
    expect(await loadTargetSettings(db.pool)).toEqual({ rpmUsd: 0.5 });
  });
});
