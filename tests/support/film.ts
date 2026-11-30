import type pg from "pg";
import { approvalReaders } from "../../src/server/db/approval-readers";
import { createFilm } from "../../src/server/db/films";
import { advanceVideo } from "../../src/server/db/pipeline";
import { claimStage, commitStage, getStage } from "../../src/server/db/stages";
import { addContent, createVideoRow } from "../../src/server/db/videos";
import { filmScript } from "../../src/server/mango/content";

// A Mango film seeded exactly as the app leaves it when its plan waits for the owner. No AI and no worker: used by the
// database tests and the browser tests.

export const FILM_LINES = [{ id: "n01", text: "No flame here." }, { id: "n02", text: "It runs at 12 cm.", say: "It runs at twelve centimetres." }];

export async function filmAtPlanGate(db: pg.Pool, o: { topic?: string; facts?: string; treatment?: string; spentUsd?: number } = {}): Promise<{ videoId: string; topic: string }> {
  const topic = o.topic ?? "How a microwave heats food";
  const videoId = (await createVideoRow(db, { format: "short", kind: "mango", language: "en", topic })).id;
  await createFilm(db, videoId, { topic, size: "1080x1920", seconds: [30, 60], lang: "en" }, 400, crypto.randomUUID());
  if (o.spentUsd) await db.query("update films set live_usd = $2, state = jsonb_set(state, '{spentUsd}', to_jsonb($2::numeric)) where video_id = $1", [videoId, o.spentUsd]);
  await advanceVideo(db, { enqueue: async (id) => `job.${id}` }, videoId, approvalReaders);
  const run = (await db.query<{ id: string }>("select id from stage_runs where video_id = $1 and name = 'draft'", [videoId])).rows[0]!;
  const row = (await getStage(db, run.id))!;
  const claim = (await claimStage(db, { id: run.id, inputHash: row.inputHash, workerId: "seed", ttlMs: 60_000 }))!;
  const script = filmScript(topic, FILM_LINES, o.treatment ?? "# Treatment", o.facts ?? "- Waves heat water | sourced | https://a.example/x | a maker says so", null);
  await addContent(db, videoId, "script", { body: script, sha256: "a".repeat(64), producedBy: run.id });
  await addContent(db, videoId, "beats", { body: { beats: script.beats }, sha256: "c".repeat(64), producedBy: run.id });
  await addContent(db, videoId, "evidence", { body: { claims: script.evidence }, sha256: "d".repeat(64), producedBy: run.id });
  await commitStage(db, claim, { ok: true });
  await advanceVideo(db, { enqueue: async (id) => `job.${id}` }, videoId, approvalReaders);
  return { videoId, topic };
}
