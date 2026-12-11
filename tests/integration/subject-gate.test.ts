import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { decideGate } from "@/server/db/queue-actions";
import { loadQueue } from "@/server/db/queue-data";
import { saveSubject, type SubjectModel } from "@/server/models/subject";
import { withTestDb, type TestDb } from "../support/db";
import { filmAtPlanGate } from "../support/film";

// A kit-2 Anything in 3D film's script is approved only once the owner picked its subject model, or chose to build it in code.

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

const owner = async () => {
  const id = crypto.randomUUID();
  await db.pool.query("insert into sessions (id, token_hash, expires_at, absolute_expires_at) values ($1, $2, clock_timestamp() + interval '1 hour', clock_timestamp() + interval '7 days')", [id, `t-${id}`]);
  return { kind: "session" as const, sessionId: id };
};
const queues = { stage: { enqueue: async (id: string) => `job.${id}` }, upload: { enqueueUpload: async () => "job" } };
const decide = async (videoId: string, kind: "approve" | "send_back" = "approve", note = "") => {
  const q = await loadQueue(db.pool, new Set(), { videoId });
  const item = q.items[0];
  if (item?.kind !== "gate") throw new Error("no gate card");
  return decideGate(db.pool, queues, await owner(), { videoId, gate: "script", seenHash: item.hash, seenVersions: item.versions, note }, kind);
};
const model: SubjectModel = { id: "nasa:rover", source: "nasa", name: "Rover", author: "NASA", licence: "public domain", url: "https://x", triangles: 10, size: [1, 1, 1], pieces: [], smallPieces: 0, pictures: [] };
const PICK = "Pick the subject model first (or choose Build in code).";

describe("script approval and the subject model", () => {
  it("refuses a kit-2 film with no pick, and one made before the picker", async () => {
    const f = await filmAtPlanGate(db.pool, { style: "anything-3d" });
    expect(await decide(f.videoId)).toEqual({ ok: false, message: PICK });
    await db.ownerPool.query("update films set subject = null where video_id = $1", [f.videoId]);
    expect(await decide(f.videoId)).toEqual({ ok: false, message: PICK });
  });
  it("refuses while the model is still being prepared", async () => {
    const f = await filmAtPlanGate(db.pool, { style: "anything-3d" });
    await saveSubject(db.pool, f.videoId, { status: "ready", model });
    expect(await decide(f.videoId)).toEqual({ ok: false, message: PICK });
  });
  it("approves with a chosen model", async () => {
    const f = await filmAtPlanGate(db.pool, { style: "anything-3d" });
    await saveSubject(db.pool, f.videoId, { status: "chosen", model });
    expect(await decide(f.videoId)).toMatchObject({ ok: true });
  });
  it("approves with Build in code", async () => {
    const f = await filmAtPlanGate(db.pool, { style: "anything-3d" });
    await saveSubject(db.pool, f.videoId, { status: "code", reason: "" });
    expect(await decide(f.videoId)).toMatchObject({ ok: true });
  });
  it("a kit-1 film needs no pick", async () => {
    const f = await filmAtPlanGate(db.pool, { style: "anything-3d" });
    await db.ownerPool.query("update films set state = state - 'kit' where video_id = $1", [f.videoId]);
    expect(await decide(f.videoId)).toMatchObject({ ok: true });
  });
  it("sending back needs no pick", async () => {
    const f = await filmAtPlanGate(db.pool, { style: "anything-3d" });
    expect(await decide(f.videoId, "send_back", "shorter hook")).toMatchObject({ ok: true });
  });
});
