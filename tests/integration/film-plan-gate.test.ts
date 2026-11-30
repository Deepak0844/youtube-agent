import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { decideGate } from "@/server/db/queue-actions";
import { loadQueue } from "@/server/db/queue-data";
import { addContent } from "@/server/db/videos";
import { filmScript } from "@/server/mango/content";
import { withTestDb, type TestDb } from "../support/db";
import { filmAtPlanGate } from "../support/film";

// What the owner sees when a film's plan waits for approval, and that an approval covers exactly that.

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
const card = async (videoId: string) => {
  const q = await loadQueue(db.pool, new Set(), { videoId });
  const item = q.items[0];
  if (item?.kind !== "gate") throw new Error("no gate card");
  return item;
};

describe("a film's plan at the approval", () => {
  it("shows the facts, the lines it skipped, the treatment, the spoken lines and the money", async () => {
    const f = await filmAtPlanGate(db.pool, { facts: "- Waves heat water | sourced | https://a.example/x | a maker says so\n- broken line", spentUsd: 0.5 });
    const item = await card(f.videoId);
    expect(item.gate).toBe("script");
    expect(item.content).toEqual({
      kind: "film_plan",
      facts: [{ claim: "Waves heat water", label: "sourced", links: ["https://a.example/x"], linkText: "", note: "a maker says so" }],
      skipped: ["- broken line"],
      treatment: "# Treatment",
      lines: [{ id: "n01", text: "No flame here." }, { id: "n02", text: "It runs at 12 cm.", say: "It runs at twelve centimetres." }],
      limitInr: 400,
      usedInr: 48,
    });
  });

  it("a plan that changed after the card was shown cannot be approved with the old card", async () => {
    const f = await filmAtPlanGate(db.pool);
    const seen = await card(f.videoId);
    const next = filmScript("t", [{ id: "n01", text: "A different line." }], "# New", "No facts needed.", "r2");
    await addContent(db.pool, f.videoId, "script", { body: next, sha256: "b".repeat(64) });
    const r = await decideGate(db.pool, queues, await owner(), { videoId: f.videoId, gate: "script", seenHash: seen.hash, seenVersions: seen.versions, note: "" }, "approve");
    expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/changed/i) });
  });

  it("a send-back needs a note", async () => {
    const f = await filmAtPlanGate(db.pool);
    const seen = await card(f.videoId);
    const r = await decideGate(db.pool, queues, await owner(), { videoId: f.videoId, gate: "script", seenHash: seen.hash, seenVersions: seen.versions, note: "" }, "send_back");
    expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/note/i) });
  });

  it("another kind of video's script card is unchanged", async () => {
    const f = await filmAtPlanGate(db.pool);
    await db.pool.query("delete from films where video_id = $1", [f.videoId]);
    await db.pool.query("update videos set kind = 'collage' where id = $1", [f.videoId]);
    const q = await loadQueue(db.pool, new Set(), { videoId: f.videoId });
    expect(q.items.map((i) => (i.kind === "gate" ? i.content.kind : i.kind))).not.toContain("film_plan");
  });
});
