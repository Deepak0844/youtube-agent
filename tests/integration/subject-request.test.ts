import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "@/server/core/content-hash";
import type { FilmRequest } from "@/server/core/film-form";
import { approveGate, liveGateHash } from "@/server/db/approvals";
import { startFilm, type FilmChecks } from "@/server/db/film-create";
import { setSetting } from "@/server/db/settings";
import { changeSubject, requestSubject } from "@/server/db/subject-request";
import { addContent } from "@/server/db/videos";
import type { SourceDeps } from "@/server/models/sources";
import { loadLiveSubject, loadSubject, saveSubject, type SubjectModel } from "@/server/models/subject";
import { withTestDb, type TestDb } from "./../support/db";

// A subject pick becomes one queued 'subject' run: only for a kit-2 film, before its script is approved, one at a time,
// and only for an id the app's own fresh search still offers.

let db: TestDb, root = "";
const enqueued: string[] = [];
const queue = { enqueue: async (id: string) => { enqueued.push(id); return `job.${id}`; } };
const sources: SourceDeps = { getKey: async () => null, fetch: async (url) => (url.startsWith("https://api.polyhaven.com") ? Response.json({}) : new Response("no", { status: 404 })) };
const SUIT = "nasa:advanced-crew-escape-suit", WORDS = "Advanced Crew Escape Suit";
beforeAll(async () => {
  db = await withTestDb();
}, 120_000);
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
  await setSetting(db.pool, "engine.enabled", true, { actor: "session" });
  root = await mkdtemp(path.join(tmpdir(), "subjreq-"));
  enqueued.length = 0;
});

const OWNER = { kind: "session" as const, sessionId: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e93" };
const ready: FilmChecks = { voiceProblem: async () => null };
const film = async (): Promise<string> => {
  const input = { topic: "How an astronaut escape suit works", size: "1080x1920", seconds: [30, 60], lang: "en", channelId: null, requestId: crypto.randomUUID(), style: "anything-3d" } as FilmRequest;
  const r = await startFilm(db.pool, { enqueue: async (id: string) => `job.${id}` }, OWNER, input, ready);
  if (!r.ok) throw new Error(r.message);
  return r.videoId;
};
const ask = (id: string, model = SUIT) => requestSubject(db.pool, queue, id, model, WORDS, { sources, root });

describe("subject request", () => {
  it("queues one run and saves the pick as being prepared", async () => {
    const id = await film();
    expect(await ask(id)).toEqual({ ok: true });
    const runs = await db.pool.query<{ id: string }>("select id from stage_runs where video_id = $1 and name = 'subject' and status = 'queued'", [id]);
    expect(runs.rowCount).toBe(1);
    expect(enqueued).toEqual([runs.rows[0]!.id]);
    expect(await loadSubject(db.pool, id)).toEqual({ status: "trying", id: SUIT, words: WORDS, stageRunId: runs.rows[0]!.id });
  });
  it("a pick whose run ended without saving (crash, timeout, cancel) does not lock the film", async () => {
    const id = await film();
    await ask(id);
    await db.pool.query("update stage_runs set status = 'failed' where video_id = $1 and name = 'subject'", [id]);
    expect(await loadLiveSubject(db.pool, id)).toEqual({ status: "failed", id: SUIT, message: "Preparing that model stopped. Try again or pick another." });
    expect(await changeSubject(db.pool, id, { do: "clear" })).toEqual({ ok: true });
    await ask(id);
    await db.pool.query("update stage_runs set status = 'cancelled' where video_id = $1 and name = 'subject'", [id]);
    expect(await ask(id)).toEqual({ ok: true });
  });
  it("refuses a second pick while one is being prepared", async () => {
    const id = await film();
    await ask(id);
    expect(await ask(id)).toEqual({ ok: false, message: "A model is already being prepared." });
  });
  it("refuses once the script is approved", async () => {
    const id = await film();
    await addContent(db.pool, id, "script", { body: { text: "v1" }, sha256: sha256Hex("script-1") });
    const r = await approveGate(db.pool, { videoId: id, gate: "script", seenHash: (await liveGateHash(db.pool, id, "script"))!.hash, actor: OWNER });
    expect(r.ok).toBe(true);
    expect(await ask(id)).toEqual({ ok: false, message: "The script is approved, so the subject is fixed." });
  });
  it("refuses a kit-1 film", async () => {
    const id = await film();
    await db.ownerPool.query("update films set state = state - 'kit' where video_id = $1", [id]);
    expect(await ask(id)).toEqual({ ok: false, message: "This film does not use a subject model." });
  });
  it("refuses an id the fresh search does not offer", async () => {
    const id = await film();
    expect(await ask(id, "sketchfab:abc123")).toEqual({ ok: false, message: "That model is no longer offered. Search again." });
    expect(await loadSubject(db.pool, id)).toBeNull();
  });

});

describe("changing the pick", () => {
  const model: SubjectModel = { id: "nasa:rover", source: "nasa", name: "Rover", author: "NASA", licence: "public domain", url: "https://x", triangles: 10, size: [1, 1, 1], pieces: [], smallPieces: 0, pictures: [] };
  it("confirms a prepared model, and goes back to the search", async () => {
    const id = await film();
    await saveSubject(db.pool, id, { status: "ready", model });
    expect(await changeSubject(db.pool, id, { do: "confirm" })).toEqual({ ok: true });
    expect(await loadSubject(db.pool, id)).toEqual({ status: "chosen", model });
    expect(await changeSubject(db.pool, id, { do: "clear" })).toEqual({ ok: true });
    expect(await loadSubject(db.pool, id)).toBeNull();
  });
  it("cannot confirm before a model is prepared, nor change while one is", async () => {
    const id = await film();
    expect(await changeSubject(db.pool, id, { do: "confirm" })).toEqual({ ok: false, message: "Pick a model first." });
    await ask(id);
    for (const a of [{ do: "clear" as const }, { do: "code" as const, reason: "x" }]) expect(await changeSubject(db.pool, id, a)).toEqual({ ok: false, message: "A model is already being prepared." });
  });
  it("Build in code keeps the reason", async () => {
    const id = await film();
    expect(await changeSubject(db.pool, id, { do: "code", reason: "  no model looks right  " })).toEqual({ ok: true });
    expect(await loadSubject(db.pool, id)).toEqual({ status: "code", reason: "no model looks right" });
  });
  it("nothing changes once the script is approved", async () => {
    const id = await film();
    await saveSubject(db.pool, id, { status: "code", reason: "" });
    await addContent(db.pool, id, "script", { body: { text: "v1" }, sha256: sha256Hex("script-1") });
    await approveGate(db.pool, { videoId: id, gate: "script", seenHash: (await liveGateHash(db.pool, id, "script"))!.hash, actor: OWNER });
    expect(await changeSubject(db.pool, id, { do: "clear" })).toEqual({ ok: false, message: "The script is approved, so the subject is fixed." });
  });
});
