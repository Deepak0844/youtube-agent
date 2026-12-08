import type pg from "pg";
import { approvalReaders } from "../../src/server/db/approval-readers";
import { approveGate, liveGateHash } from "../../src/server/db/approvals";
import { createFilm } from "../../src/server/db/films";
import { advanceVideo } from "../../src/server/db/pipeline";
import { claimStage, commitStage, getStage, type Claim } from "../../src/server/db/stages";
import { addContent, createVideoRow } from "../../src/server/db/videos";
import { filmScript } from "../../src/server/mango/content";

// A Mango film seeded exactly as the app leaves it when its plan waits for the owner. No AI and no worker: used by the
// database tests and the browser tests.

export const FILM_LINES = [{ id: "n01", text: "No flame here." }, { id: "n02", text: "It runs at 12 cm.", say: "It runs at twelve centimetres." }];

export async function filmAtPlanGate(db: pg.Pool, o: { topic?: string; facts?: string; treatment?: string; spentUsd?: number; style?: "blender-3d" | "anything-3d"; reviewFrames?: boolean } = {}): Promise<{ videoId: string; topic: string }> {
  const topic = o.topic ?? "How a microwave heats food";
  const videoId = (await createVideoRow(db, { format: "short", kind: "mango", language: "en", topic })).id;
  await createFilm(db, videoId, { topic, size: "1080x1920", seconds: [30, 60], lang: "en", ...(o.style && { style: o.style }), ...(o.reviewFrames && { checkPictures: true }) }, 400, crypto.randomUUID(), { reviewFrames: o.reviewFrames ?? false });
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

/** A 3D film whose test pictures wait for the owner, as the worker leaves it. `pictures` are the stored file names. */
export async function filmAtLookGate(db: pg.Pool, o: { topic?: string; pictures?: string[]; objects?: unknown; style?: "anything-3d" } = {}): Promise<{ videoId: string; topic: string }> {
  const f = await filmAtPlanGate(db, { ...(o.topic && { topic: o.topic }), style: o.style ?? "blender-3d", reviewFrames: o.style !== undefined });
  await approvePlan(db, f.videoId);
  await advanceVideo(db, { enqueue: async (id) => `job.${id}` }, f.videoId, approvalReaders);
  const run = (await db.query<{ id: string }>("select id from stage_runs where video_id = $1 and name = 'look'", [f.videoId])).rows[0]!;
  const claim = (await claimStage(db, { id: run.id, inputHash: (await getStage(db, run.id))!.inputHash, workerId: "seed", ttlMs: 60_000 }))!;
  const files = o.pictures ?? ["look-0123abcd-1.jpg", "look-0123abcd-2.jpg", "look-0123abcd-3.jpg"];
  await addContent(db, f.videoId, "look_frames", { body: { files, filmSha: "f".repeat(64), back: null, ...(o.objects !== undefined && { objects: o.objects }) }, sha256: "e".repeat(64), producedBy: run.id });
  await commitStage(db, claim, { ok: true });
  await advanceVideo(db, { enqueue: async (id) => `job.${id}` }, f.videoId, approvalReaders);
  return f;
}

async function approvePlan(db: pg.Pool, videoId: string): Promise<void> {
  const sid = crypto.randomUUID();
  await db.query("insert into sessions (id, token_hash, expires_at, absolute_expires_at) values ($1, $2, clock_timestamp() + interval '1 hour', clock_timestamp() + interval '7 days')", [sid, `film-${sid}`]);
  const live = (await liveGateHash(db, videoId, "script"))!;
  await approveGate(db, { videoId, gate: "script", seenHash: live.hash, actor: { kind: "session", sessionId: sid } });
}

/** The plan approved and the film step running, as a worker leaves it part way: for the video page tests. */
export async function filmBeingMade(db: pg.Pool, videoId: string, percent: number): Promise<Claim> {
  await approvePlan(db, videoId);
  await advanceVideo(db, { enqueue: async (id) => `job.${id}` }, videoId, approvalReaders);
  const run = (await db.query<{ id: string }>("select id from stage_runs where video_id = $1 and name = 'render'", [videoId])).rows[0]!;
  const row = (await getStage(db, run.id))!;
  const claim = (await claimStage(db, { id: run.id, inputHash: row.inputHash, workerId: "seed", ttlMs: 3_600_000 }))!;
  await db.query("update stage_runs set result = jsonb_build_object('percent', $2::int) where id = $1", [run.id, percent]);
  return claim;
}

/** The film step finished, with the files it keeps, as a worker leaves it. */
export async function filmMade(db: pg.Pool, videoId: string, o: { objects?: unknown } = {}): Promise<void> {
  const claim = await filmBeingMade(db, videoId, 99);
  await commitStage(db, claim, { files: ["final.mp4", "poster.jpg", "subtitles.srt", "CREDITS.txt"], warnings: [], ...(o.objects !== undefined && { objects: o.objects }) });
  // as long as a real film takes: this step's time is what later films' "time left" is worked out from
  await db.query("update stage_runs set created_at = updated_at - interval '21 minutes' where id = $1", [claim.stageRunId]);
}
