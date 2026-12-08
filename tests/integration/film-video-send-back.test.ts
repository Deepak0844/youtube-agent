import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sha256Hex } from "@/server/core/content-hash";
import { approvalReaders } from "@/server/db/approval-readers";
import { approveGate, changeableFilm, liveGateHash, sendBack } from "@/server/db/approvals";
import { createFilm } from "@/server/db/films";
import { advanceVideo, readNextAction } from "@/server/db/pipeline";
import { decideGate } from "@/server/db/queue-actions";
import { loadQueue } from "@/server/db/queue-data";
import { claimStage, commitStage, getStage } from "@/server/db/stages";
import { addContent, createVideoRow } from "@/server/db/videos";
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
async function step(videoId: string, name: string, content: Array<[Parameters<typeof addContent>[2], unknown]>) {
  await advanceVideo(db.pool, queue, videoId, approvalReaders);
  const run = (await db.pool.query<{ id: string }>("select id from stage_runs where video_id = $1 and name = $2 and status = 'queued'", [videoId, name])).rows[0]!;
  const claim = (await claimStage(db.pool, { id: run.id, inputHash: (await getStage(db.pool, run.id))!.inputHash, workerId: "t", ttlMs: 60_000 }))!;
  for (const [kind, body] of content) await addContent(db.pool, videoId, kind, { body, sha256: sha256Hex(JSON.stringify(body)), producedBy: run.id });
  await commitStage(db.pool, claim, { ok: true });
}
async function finished(style: "cartoon-world" | "blender-3d" | "anything-3d") {
  const videoId = (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: "back" })).id;
  await createFilm(db.pool, videoId, { topic: "back", size: "1080x1920", seconds: [30, 60], lang: "en", style }, 500, crypto.randomUUID());
  await step(videoId, "draft", [["script", { v: 1 }], ["beats", { v: 1 }]]);
  const plan = (await liveGateHash(db.pool, videoId, "script"))!;
  await approveGate(db.pool, { videoId, gate: "script", seenHash: plan.hash, actor: await session() });
  if (style === "blender-3d") {
    await step(videoId, "look", [["look_frames", { files: ["look-a-1.png"], filmSha: "a", back: null }]]);
    const look = (await liveGateHash(db.pool, videoId, "look"))!;
    await approveGate(db.pool, { videoId, gate: "look", seenHash: look.hash, actor: await session() });
  }
  await step(videoId, "render", []);
  await step(videoId, "qa", [["video", { cut: 1 }]]);
  return videoId;
}
const queued = async (videoId: string) => (await db.pool.query<{ name: string }>("select name from stage_runs where video_id = $1 and status = 'queued'", [videoId])).rows.map((r) => r.name);

describe("sending a finished film back", () => {
  it.each(["cartoon-world", "anything-3d"] as const)("holds the old %s video, renders once more, and brings the new one back to the same approval", async (style) => {
    const videoId = await finished(style);
    expect(await readNextAction(db.pool, videoId, approvalReaders)).toEqual({ kind: "wait_gate", gate: "video" });
    const old = (await liveGateHash(db.pool, videoId, "video"))!;
    const back = async () => sendBack(db.pool, { videoId, gate: "video", seenHash: old.hash, note: "add ramps", actor: await session() });
    expect((await back()).ok).toBe(true);
    expect((await approveGate(db.pool, { videoId, gate: "video", seenHash: old.hash, actor: await session() })).ok).toBe(false);
    await advanceVideo(db.pool, queue, videoId, approvalReaders);
    await advanceVideo(db.pool, queue, videoId, approvalReaders);
    expect(await queued(videoId)).toEqual(["render"]);

    await step(videoId, "render", []);
    await step(videoId, "qa", [["video", { cut: 2 }]]);
    const fresh = (await liveGateHash(db.pool, videoId, "video"))!;
    expect((await approveGate(db.pool, { videoId, gate: "video", seenHash: fresh.hash, actor: await session() })).ok).toBe(true);
    expect((await back()).ok).toBe(false); // approved: nothing to send back
  });
  it("starts the change from the button itself, and the card says what the film has used", async () => {
    const videoId = await finished("cartoon-world");
    const card = (await loadQueue(db.pool, new Set(), { videoId })).items[0];
    if (card?.kind !== "gate") throw new Error("not waiting at a gate");
    expect(card).toMatchObject({ canSendBack: true, change: { limitInr: 500, usedInr: 0 } });
    const q = { stage: queue, upload: { enqueueUpload: async (id: string) => `up.${id}` } };
    const input = { videoId, gate: card.gate, seenHash: card.hash, seenVersions: card.versions, note: "add ramps" };
    expect(await decideGate(db.pool, q, await session(), input, "send_back")).toEqual({ ok: true, message: "Sent back. The film will be changed to your note and rendered again." });
    expect(await queued(videoId)).toEqual(["render"]);
  });
  it("is not offered for a language version of an Anything in 3D film", async () => {
    const source = await finished("anything-3d");
    const version = await finished("anything-3d");
    expect(await changeableFilm(db.pool, version)).toBe(true);
    await db.pool.query("update films set source_video_id = $2 where video_id = $1", [version, source]);
    expect(await changeableFilm(db.pool, version)).toBe(false);
  });
  it("is still refused for a style the app cannot change", async () => {
    const videoId = await finished("blender-3d");
    const live = (await liveGateHash(db.pool, videoId, "video"))!;
    expect(await sendBack(db.pool, { videoId, gate: "video", seenHash: live.hash, note: "x", actor: await session() })).toMatchObject({ ok: false });
  });
});
