import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PUPPET_STEP_BASE } from "@/server/animi/puppet-image";
import { puppetSpent } from "@/server/animi/puppet-for";
import { insertQueuedStage } from "@/server/db/stages";
import { createVideoRow } from "@/server/db/videos";
import { withTestDb, type TestDb } from "../support/db";

// A film's picture spend is read back from the ledger, so a lost session (which deletes the work folder) never gives it a fresh budget.
let db: TestDb;
beforeAll(async () => {
  db = await withTestDb();
}, 120_000);
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
});

const intent = async (stageRunId: string, step: number, status: string, reserved: number, actual: number | null) =>
  db.ownerPool.query(
    "insert into spend_intents (id, stage_run_id, step_index, tool_call_index, call_key, status, reserved_micro_usd, actual_micro_usd) values (gen_random_uuid(), $1, $2, 0, $3, $4, $5, $6)",
    [stageRunId, step, `${stageRunId}:${step}:${status}`, status, reserved, actual],
  );

describe("puppetSpent", () => {
  it("counts this video's picture calls (done, pending, unknown) across every run, and nothing else", async () => {
    const mine = (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: "a" })).id;
    const other = (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: "b" })).id;
    const run1 = await insertQueuedStage(db.pool, { videoId: mine, name: "draft", inputHash: "h1" });
    const run2 = await insertQueuedStage(db.pool, { videoId: mine, name: "render", inputHash: "h2" });
    const run3 = await insertQueuedStage(db.pool, { videoId: other, name: "draft", inputHash: "h3" });
    await intent(run1, PUPPET_STEP_BASE + 5, "done", 250_000, 250_000);
    await intent(run1, PUPPET_STEP_BASE + 6, "unknown", 250_000, null);
    await intent(run2, PUPPET_STEP_BASE + 7, "pending", 325_000, null);
    await intent(run2, PUPPET_STEP_BASE + 8, "failed_known", 250_000, null); // refused before any money moved: not counted
    await intent(run2, 1_000_000 + 9, "done", 40_000, 40_000); // a listening call: not a picture
    await intent(run2, 3, "done", 90_000, 90_000); // a voice call: not a picture
    await intent(run3, PUPPET_STEP_BASE + 5, "done", 250_000, 250_000); // another film's
    expect(await puppetSpent(db.pool, mine)).toEqual({ made: 3, spentMicroUsd: 825_000 });
    expect(await puppetSpent(db.pool, other)).toEqual({ made: 1, spentMicroUsd: 250_000 });
  });
  it("is zero for a film that made none", async () => {
    const v = (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: "c" })).id;
    expect(await puppetSpent(db.pool, v)).toEqual({ made: 0, spentMicroUsd: 0 });
  });
});
