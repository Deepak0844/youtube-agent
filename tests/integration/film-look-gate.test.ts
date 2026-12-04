import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sha256Hex } from "@/server/core/content-hash";
import { approvalReaders } from "@/server/db/approval-readers";
import { approveGate, isApproved, liveGateHash, sendBack } from "@/server/db/approvals";
import { createFilm } from "@/server/db/films";
import { advanceVideo, readNextAction } from "@/server/db/pipeline";
import { runStage } from "@/server/db/stage-runner-adapter";
import type { StageRunnerDeps } from "@/server/core/stage-runner";
import { claimStage, commitStage, getStage } from "@/server/db/stages";
import { addContent, createVideoRow } from "@/server/db/videos";
import { versionsKey, type GateInput } from "@/server/core/queue-input";
import { loadQueue, type GateItem } from "@/server/db/queue-data";
import { decideGate } from "@/server/db/queue-actions";
import { filmAtLookGate } from "../support/film";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
beforeAll(async () => {
  vi.stubEnv("VAULT_MASTER_KEY", randomBytes(32).toString("base64")); // picture links are signed with a key the vault protects
  db = await withTestDb();
}, 120_000);
afterAll(async () => {
  await db?.stop();
});

const queue = { enqueue: async (id: string) => `job.${id}` };
async function session() {
  const id = crypto.randomUUID();
  await db.pool.query("insert into sessions (id, token_hash, expires_at, absolute_expires_at) values ($1, $2, clock_timestamp() + interval '1 hour', clock_timestamp() + interval '7 days')", [id, `l-${id}`]);
  return { kind: "session" as const, sessionId: id };
}
/** Advances, then finishes the queued step with the given content. */
async function step(videoId: string, name: string, content: Array<[Parameters<typeof addContent>[2], unknown]>) {
  await advanceVideo(db.pool, queue, videoId, approvalReaders);
  const run = (await db.pool.query<{ id: string }>("select id from stage_runs where video_id = $1 and name = $2 and status = 'queued'", [videoId, name])).rows[0]!;
  const claim = (await claimStage(db.pool, { id: run.id, inputHash: (await getStage(db.pool, run.id))!.inputHash, workerId: "t", ttlMs: 60_000 }))!;
  for (const [kind, body] of content) await addContent(db.pool, videoId, kind, { body, sha256: sha256Hex(JSON.stringify(body)), producedBy: run.id });
  await commitStage(db.pool, claim, { ok: true });
}
async function decide(videoId: string, gate: "script" | "look") {
  const live = (await liveGateHash(db.pool, videoId, gate))!;
  return approveGate(db.pool, { videoId, gate, seenHash: live.hash, actor: await session() });
}

describe("a 3D film's test-picture gate", () => {
  it("is on the route, waits after the pictures, takes a send-back, and dies when new pictures are made", async () => {
    const videoId = (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: "lock" })).id;
    await createFilm(db.pool, videoId, { topic: "lock", size: "1080x1920", seconds: [30, 60], lang: "en", style: "blender-3d" }, 400, crypto.randomUUID());
    await step(videoId, "draft", [["script", { v: 1 }], ["beats", { v: 1 }]]);
    await decide(videoId, "script");
    await step(videoId, "look", [["look_frames", { files: ["look-a-1.png"], filmSha: "a", back: null }]]);
    expect(await readNextAction(db.pool, videoId, approvalReaders)).toEqual({ kind: "wait_gate", gate: "look" });

    const live = (await liveGateHash(db.pool, videoId, "look"))!;
    expect((await sendBack(db.pool, { videoId, gate: "look", seenHash: live.hash, note: "closer please", actor: await session() })).ok).toBe(true);
    await step(videoId, "look", [["look_frames", { files: ["look-b-1.png"], filmSha: "b", back: "1" }]]);
    expect((await approveGate(db.pool, { videoId, gate: "look", seenHash: live.hash, actor: await session() })).ok).toBe(false); // the old pictures
    expect((await decide(videoId, "look")).ok).toBe(true);
    await advanceVideo(db.pool, queue, videoId, approvalReaders);
    expect((await db.pool.query("select name from stage_runs where video_id = $1 and status = 'queued'", [videoId])).rows).toEqual([{ name: "render" }]);

    await addContent(db.pool, videoId, "look_frames", { body: { files: ["look-c-1.png"], filmSha: "c", back: null }, sha256: sha256Hex("c") });
    expect(await isApproved(db.pool, videoId, "look")).toBe(false);
  });
});

describe("the test-picture card's memory note", () => {
  it("counts one hour from the film's last AI run", async () => {
    const f = await filmAtLookGate(db.pool);
    const card = async () => (await loadQueue(db.pool)).items.find((i): i is GateItem => i.videoId === f.videoId && "content" in i)!.content;
    expect(await card()).toMatchObject({ kind: "film_look", memory: null });
    const run = (await db.pool.query<{ id: string }>("select id from stage_runs where video_id = $1 and name = 'look'", [f.videoId])).rows[0]!.id;
    await db.pool.query("insert into engine_runs (video_id, stage_run_id, kind, status, ended_at) values ($1, $2, 'film', 'succeeded', clock_timestamp())", [f.videoId, run]);
    expect(await card()).toMatchObject({ memory: expect.stringMatching(/^Approve or send back before .* IST/) });
  });
});

describe("the browser cartoon world's test pictures", () => {
  const make = async (checkPictures?: true) => {
    const videoId = (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: "lock" })).id;
    await createFilm(db.pool, videoId, { topic: "lock", size: "1080x1920", seconds: [30, 60], lang: "en", style: "cartoon-world", ...(checkPictures && { checkPictures }) }, 400, crypto.randomUUID(), { reviewFrames: !!checkPictures });
    await step(videoId, "draft", [["script", { v: 1 }], ["beats", { v: 1 }]]);
    await decide(videoId, "script");
    await advanceVideo(db.pool, queue, videoId, approvalReaders);
    return (await db.pool.query<{ name: string }>("select name from stage_runs where video_id = $1 and status = 'queued'", [videoId])).rows.map((r) => r.name);
  };
  it("go straight from the plan to the film when the box is off", async () => {
    expect(await make()).toEqual(["render"]);
  });
  it("and that film still gets the long 3D limit to draw", async () => {
    expect(await make()).toEqual(["render"]);
    const run = (await db.pool.query<{ id: string }>("select id from stage_runs where name = 'render' and status = 'queued' order by created_at desc limit 1")).rows[0]!;
    // the ordinary render limit here is 50 ms; the 3D one is 5 s
    const config = { timeoutStageS: 0.05, film3dRenderTimeoutS: 5, engine: { enabled: true, buildTimeoutS: 0 }, render: { timeoutS: 0 } } as unknown as StageRunnerDeps["config"];
    const out = await runStage(db.pool, { provider: { call: async () => ({ result: 1, actualMicroUsd: 0 }) }, ttlMs: 60_000, workerId: "t", config, handler: async () => (await new Promise((r) => setTimeout(r, 300)), {}) }, { stageRunId: run.id, inputHash: (await getStage(db.pool, run.id))!.inputHash });
    expect(out.kind).toBe("committed");
  });
  it("are made first when the box is ticked", async () => {
    expect(await make(true)).toEqual(["look"]);
  });
});

describe("the test pictures on the queue", () => {
  const q = { stage: queue, upload: { enqueueUpload: async (id: string) => `up.${id}` } };
  const card = async (videoId: string) => {
    const item = (await loadQueue(db.pool, new Set(), { videoId })).items[0];
    if (item?.kind !== "gate") throw new Error("not waiting at a gate");
    return item;
  };
  const input = (c: Awaited<ReturnType<typeof card>>, note?: string): GateInput => ({ videoId: c.videoId, gate: c.gate, seenHash: c.hash, seenVersions: c.versions, note });

  it("shows the newest pictures, drops a file name it did not make, and takes a send-back and an approval", async () => {
    const f = await filmAtLookGate(db.pool, { pictures: ["look-0123abcd-1.jpg", "../../etc/passwd", "look-0123abcd-2.png"] });
    const first = await card(f.videoId);
    expect(first.gate).toBe("look");
    if (first.content.kind !== "film_look") throw new Error(first.content.kind);
    expect(first.content.pictures).toHaveLength(2);
    expect(first.content.pictures[0]).toContain(`videos/${f.videoId}/look-0123abcd-1.jpg`);

    expect(await decideGate(db.pool, q, await session(), input(first, "closer on the key"), "send_back")).toEqual({ ok: true, message: "Sent back. New pictures will follow your note." });
    expect((await db.pool.query("select name from stage_runs where video_id = $1 and status = 'queued'", [f.videoId])).rows).toEqual([{ name: "look" }]);
  });

  it("names the film's new objects, leaving out a bad stored name", async () => {
    const named = await card((await filmAtLookGate(db.pool, { objects: ["crane", "<b>", 3, "../x", "road-roller"] })).videoId);
    expect(named.content).toMatchObject({ objects: ["crane", "road-roller"] });
    await db.reset();
    expect((await card((await filmAtLookGate(db.pool)).videoId)).content).toMatchObject({ objects: [] });
  });

  it("refuses to approve pictures that were replaced", async () => {
    const f = await filmAtLookGate(db.pool);
    const seen = await card(f.videoId);
    await addContent(db.pool, f.videoId, "look_frames", { body: { files: ["look-99999999-1.jpg"], filmSha: "9", back: null }, sha256: sha256Hex("9") });
    expect(await decideGate(db.pool, q, await session(), input(seen), "approve")).toEqual({ ok: false, message: "These pictures were replaced. Reload." });
    const now = await card(f.videoId);
    expect(now.versions).not.toBe(versionsKey({}));
    expect(await decideGate(db.pool, q, await session(), input(now), "approve")).toEqual({ ok: true, message: "Approved. The long render starts now." });
  });
});
