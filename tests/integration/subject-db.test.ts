import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FilmRequest } from "@/server/core/film-form";
import { startFilm, type FilmChecks } from "@/server/db/film-create";
import { setSetting } from "@/server/db/settings";
import { loadSubject, saveSubject, type SubjectModel } from "@/server/models/subject";
import { withTestDb, type TestDb } from "../support/db";

// The film's subject pick is stored in its own row and reads back exactly; anything else reads as no pick.

let db: TestDb;
beforeAll(async () => {
  db = await withTestDb();
}, 120_000);
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
  await setSetting(db.pool, "engine.enabled", true, { actor: "session" });
});

const OWNER = { kind: "session" as const, sessionId: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e93" };
const ready: FilmChecks = { voiceProblem: async () => null };
const film = async (): Promise<string> => {
  const input: FilmRequest = { topic: "Why a concrete mixer truck keeps turning", size: "1080x1920", seconds: [30, 60], lang: "en", channelId: null, requestId: crypto.randomUUID(), style: "anything-3d" } as FilmRequest;
  const r = await startFilm(db.pool, { enqueue: async (id: string) => `job.${id}` }, OWNER, input, ready);
  if (!r.ok) throw new Error(r.message);
  return r.videoId;
};
const model: SubjectModel = { id: "nasa:rover", source: "nasa", name: "Rover", author: "NASA", licence: "public domain", url: "https://x", triangles: 10, size: [1, 1, 1], pieces: [{ n: 1, node: 0, triangles: 10, size: [1, 1, 1], center: [0, 0.5, 0] }], smallPieces: 0, pictures: [] };

describe("film subject storage", () => {
  it("saves and loads a pick", async () => {
    const id = await film();
    expect(await loadSubject(db.pool, id)).toBeNull();
    await saveSubject(db.pool, id, { status: "chosen", model });
    expect(await loadSubject(db.pool, id)).toEqual({ status: "chosen", model });
    await saveSubject(db.pool, id, null);
    expect(await loadSubject(db.pool, id)).toBeNull();
  });
  it("reads a value it did not write as no pick", async () => {
    const id = await film();
    await db.ownerPool.query("update films set subject = $2::jsonb where video_id = $1", [id, JSON.stringify({ status: "chosen", model: { id: "../../x" } })]);
    expect(await loadSubject(db.pool, id)).toBeNull();
  });
});
