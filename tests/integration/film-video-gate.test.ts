import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { approvalReaders } from "@/server/db/approval-readers";
import { approveGate, liveGateHash, sendBack } from "@/server/db/approvals";
import { advanceVideo, readNextAction } from "@/server/db/pipeline";
import { loadQueue } from "@/server/db/queue-data";
import { claimStage, commitStage, getStage } from "@/server/db/stages";
import { addContent } from "@/server/db/videos";
import { filmAtPlanGate, filmMade } from "../support/film";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
beforeAll(async () => {
  vi.stubEnv("VAULT_MASTER_KEY", randomBytes(32).toString("base64"));
  db = await withTestDb();
}, 120_000);
afterAll(async () => {
  await db?.stop();
});

const queue = { enqueue: async (id: string) => `job.${id}` };
async function session() {
  const id = crypto.randomUUID();
  await db.pool.query("insert into sessions (id, token_hash, expires_at, absolute_expires_at) values ($1, $2, clock_timestamp() + interval '1 hour', clock_timestamp() + interval '7 days')", [id, `v-${id}`]);
  return { kind: "session" as const, sessionId: id };
}

/** A finished film whose video waits for the owner. */
async function filmAtVideoGate(): Promise<string> {
  const { videoId } = await filmAtPlanGate(db.pool);
  await filmMade(db.pool, videoId);
  await addContent(db.pool, videoId, "video", { body: { v: 1 }, sha256: "9".repeat(64) });
  for (let i = 0; i < 3; i++) {
    await advanceVideo(db.pool, queue, videoId, approvalReaders);
    const run = (await db.pool.query<{ id: string }>("select id from stage_runs where video_id = $1 and status = 'queued'", [videoId])).rows[0];
    if (!run) break;
    const claim = (await claimStage(db.pool, { id: run.id, inputHash: (await getStage(db.pool, run.id))!.inputHash, workerId: "t", ttlMs: 60_000 }))!;
    await commitStage(db.pool, claim, { ok: true });
  }
  expect(await readNextAction(db.pool, videoId, approvalReaders)).toEqual({ kind: "wait_gate", gate: "video" });
  return videoId;
}

// No step reads a note on a finished film (its plan is locked), so a send-back could only strand it.
describe("a finished film's video gate", () => {
  it("refuses a send-back and records nothing", async () => {
    const videoId = await filmAtVideoGate();
    const live = (await liveGateHash(db.pool, videoId, "video"))!;
    const r = await sendBack(db.pool, { videoId, gate: "video", seenHash: live.hash, note: "fix the casing line", actor: await session() });
    expect(r).toEqual({ ok: false, reason: "a finished film cannot be changed from a note. Approve it, or cancel it and make a new one" });
    expect((await db.pool.query("select 1 from approvals where video_id = $1 and gate = 'video'", [videoId])).rows).toEqual([]);
  });

  it("frees a film that an earlier send-back stranded", async () => {
    const videoId = await filmAtVideoGate();
    const live = (await liveGateHash(db.pool, videoId, "video"))!;
    const who = await session();
    const snap = (await db.pool.query<{ id: string }>("select id from video_content where video_id = $1 and kind = 'video'", [videoId])).rows[0]!;
    await db.pool.query(
      "insert into approvals (video_id, gate, content_hash, content_versions, decision, note, decided_by, session_id) values ($1, 'video', $2, $3::jsonb, 'sent_back', 'old note', 'session', $4)",
      [videoId, live.hash, JSON.stringify({ video: { id: snap.id, version: 1 } }), who.sessionId],
    );
    const card = (await loadQueue(db.pool, new Set(), { videoId })).items[0];
    if (card?.kind !== "gate") throw new Error("not waiting at a gate");
    expect(card.sentBackNote).toBeNull();
    expect(card.canSendBack).toBe(false);
    expect((await approveGate(db.pool, { videoId, gate: "video", seenHash: live.hash, actor: who })).ok).toBe(true);
  });
});
