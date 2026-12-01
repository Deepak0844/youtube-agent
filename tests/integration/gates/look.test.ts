import { afterAll, beforeAll, describe, it } from "vitest";
import { gateById } from "@/server/core/gates";
import { withTestDb, type TestDb } from "../../support/db";
import { bumpContent, gateFixture } from "../../support/gate-fixture";
import { expectApprovalVoidedByChange, expectSessionRequired, expectStaleHashRejected, expectTokenCannotPass } from "../../support/gate-invariants";

let db: TestDb;
beforeAll(async () => {
  db = await withTestDb();
});
afterAll(async () => {
  await db?.stop();
});

// The test pictures of a 3D film: approving them starts the long render.
describe("look gate", () => {
  const gate = gateById("look");
  it("only_a_session_can_approve", async () => {
    await expectSessionRequired(gate, (await gateFixture(db.pool, "look")).act);
  });
  it("a_token_cannot_pass", async () => {
    await expectTokenCannotPass(gate, (await gateFixture(db.pool, "look")).act);
  });
  it("a_stale_hash_is_rejected", async () => {
    await expectStaleHashRejected(gate, (await gateFixture(db.pool, "look")).act);
  });
  it("new pictures void the hash the owner saw", async () => {
    const f = await gateFixture(db.pool, "look");
    await expectApprovalVoidedByChange(gate, () => bumpContent(db.pool, f.videoId, "look_frames"), f.act);
  });
});
