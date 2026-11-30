import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { approvalReaders } from "@/server/db/approval-readers";
import { liveGateHash, approveGate, sendBack } from "@/server/db/approvals";
import { createFilm } from "@/server/db/films";
import { advanceAll, advanceVideo, readNextAction } from "@/server/db/pipeline";
import { claimStage, commitStage, getStage } from "@/server/db/stages";
import { addContent, createVideoRow } from "@/server/db/videos";
import type { FilmBrief } from "@/server/mango/prompts";
import { withTestDb, type TestDb } from "../support/db";

// A Mango film's route in the database: research and plan, the owner's approval of the plan, the film, the check.
// SAFETY: films made earlier by the terminal command have no films row and must never be worked on (that would spend money).

let db: TestDb;
beforeAll(async () => {
  db = await withTestDb();
});
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
});

const brief: FilmBrief = { topic: "How a microwave heats food", size: "1080x1920", seconds: [30, 60], lang: "en" };
const queue = () => {
  const calls: string[] = [];
  return { calls, enqueue: async (id: string) => (calls.push(id), `job.${id}`) };
};
const video = async (kind: "mango" | "collage" = "mango") => (await createVideoRow(db.pool, { format: "short", kind, language: "en", topic: brief.topic })).id;
const film = async () => {
  const v = await video();
  await createFilm(db.pool, v, brief, 400, crypto.randomUUID());
  return v;
};
const stages = async (v: string) => (await db.pool.query<{ id: string; name: string; input_hash: string }>("select id, name, input_hash from stage_runs where video_id = $1 order by created_at, id", [v])).rows;
const session = async () => {
  const id = crypto.randomUUID();
  await db.pool.query("insert into sessions (id, token_hash, expires_at, absolute_expires_at) values ($1, $2, clock_timestamp() + interval '1 hour', clock_timestamp() + interval '7 days')", [id, `t-${id}`]);
  return { kind: "session" as const, sessionId: id };
};
async function succeed(stageId: string) {
  const row = (await getStage(db.pool, stageId))!;
  const c = (await claimStage(db.pool, { id: stageId, inputHash: row.inputHash, workerId: "w", ttlMs: 60_000 }))!;
  expect(await commitStage(db.pool, c, { ok: true })).toBe(true);
}
const plan = (v: string, n: number) => addContent(db.pool, v, "script", { body: { n }, sha256: String(n).repeat(64).slice(0, 64) });

describe("a film with no films row (made by the old terminal command)", () => {
  it("has nothing to do, and the sweep makes no job for it, with or without a script", async () => {
    const bare = await video();
    const scripted = await video();
    await plan(scripted, 1);
    const q = queue();
    await advanceAll(db.pool, q, approvalReaders);
    await advanceAll(db.pool, q, approvalReaders);
    expect(q.calls).toEqual([]);
    for (const v of [bare, scripted]) {
      expect(await stages(v)).toEqual([]);
      expect(await readNextAction(db.pool, v, approvalReaders)).toBeNull();
    }
  });
});

describe("a film made from the app", () => {
  it("plans first, waits for the owner's approval of the plan, then makes the film", async () => {
    const v = await film();
    const q = queue();
    await advanceVideo(db.pool, q, v, approvalReaders);
    const [draft] = await stages(v);
    expect(draft!.name).toBe("draft");
    await succeed(draft!.id);
    await plan(v, 1);
    expect(await readNextAction(db.pool, v, approvalReaders)).toEqual({ kind: "wait_gate", gate: "script" });
    const live = (await liveGateHash(db.pool, v, "script"))!;
    expect((await approveGate(db.pool, { videoId: v, gate: "script", seenHash: live.hash, actor: await session() })).ok).toBe(true);
    expect(await readNextAction(db.pool, v, approvalReaders)).toMatchObject({ kind: "enqueue", stage: "render" });
  });

  it("makes a new plan for every send-back, even with the same note twice", async () => {
    const v = await film();
    const q = queue();
    const who = await session();
    await advanceVideo(db.pool, q, v, approvalReaders);
    await succeed((await stages(v))[0]!.id);
    const hashes = [(await stages(v))[0]!.input_hash];
    for (const n of [1, 2]) {
      await plan(v, n);
      const live = (await liveGateHash(db.pool, v, "script"))!;
      expect((await sendBack(db.pool, { videoId: v, gate: "script", seenHash: live.hash, note: "make it shorter", actor: who })).ok).toBe(true);
      await advanceVideo(db.pool, q, v, approvalReaders);
      const last = (await stages(v)).at(-1)!;
      expect(last.name).toBe("draft");
      hashes.push(last.input_hash);
      await succeed(last.id);
    }
    expect(new Set(hashes).size).toBe(3);
  });

  it("leaves other videos' script feedback as it was (the note only, so old hashes stay)", async () => {
    const v = await video("collage");
    const who = await session();
    await plan(v, 1);
    await db.pool.query("update videos set status = 'waiting' where id = $1", [v]);
    const live = (await liveGateHash(db.pool, v, "script"))!;
    await sendBack(db.pool, { videoId: v, gate: "script", seenHash: live.hash, note: "make it shorter", actor: who });
    const c = await db.pool.connect();
    try {
      expect(await approvalReaders.feedback(c, v)).toBe("make it shorter");
      expect(await approvalReaders.filmFeedback!(c, v)).toBe("1:make it shorter");
    } finally {
      c.release();
    }
  });
});
