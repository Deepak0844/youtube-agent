import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { versionsKey } from "@/server/core/queue-input";
import { approvalReaders } from "@/server/db/approval-readers";
import { liveGateHash } from "@/server/db/approvals";
import { advanceVideo } from "@/server/db/pipeline";
import { decideGate } from "@/server/db/queue-actions";
import { claimStage, commitStage, getStage } from "@/server/db/stages";
import { addContent } from "@/server/db/videos";
import { loadFilm } from "@/server/db/films";
import { needsSubject } from "@/server/models/subject";
import { ensureChannel } from "../support/channel-fixture";
import { filmAtPlanGate, filmMade } from "../support/film";
import { withTestDb, type TestDb } from "../support/db";

// Approving a finished film also makes the other-language film it asked for: once, in the same transaction, and only then.

let db: TestDb;
let root: string;
beforeAll(async () => {
  vi.stubEnv("VAULT_MASTER_KEY", randomBytes(32).toString("base64"));
  db = await withTestDb();
}, 120_000);
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
  root = mkdtempSync(path.join(tmpdir(), "versions-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const started: string[] = [];
const queue = { enqueue: async (id: string) => (started.push(id), `job.${id}`) };
const queues = { stage: queue } as never;
async function session() {
  const id = crypto.randomUUID();
  await db.pool.query("insert into sessions (id, token_hash, expires_at, absolute_expires_at) values ($1, $2, clock_timestamp() + interval '1 hour', clock_timestamp() + interval '7 days')", [id, `v-${id}`]);
  return { kind: "session" as const, sessionId: id };
}

/** A finished 3D Cartoon World film (style and extra language set on its row) whose video waits for the owner. */
async function finishedFilm(o: { style?: string; also?: unknown; skipDrawing?: boolean } = {}): Promise<string> {
  const { videoId } = await filmAtPlanGate(db.pool);
  await db.pool.query("update films set brief = jsonb_set(brief, '{style}', to_jsonb($2::text)), also = $3::jsonb where video_id = $1", [videoId, o.style ?? "cartoon-world", JSON.stringify(o.also ?? [{ lang: "ta", channelId: null }])]);
  await filmMade(db.pool, videoId);
  await addContent(db.pool, videoId, "video", { body: { v: 1 }, sha256: "9".repeat(64) });
  for (let i = 0; i < 3; i++) {
    await advanceVideo(db.pool, queue, videoId, approvalReaders);
    const run = (await db.pool.query<{ id: string }>("select id from stage_runs where video_id = $1 and status = 'queued'", [videoId])).rows[0];
    if (!run) break;
    const claim = (await claimStage(db.pool, { id: run.id, inputHash: (await getStage(db.pool, run.id))!.inputHash, workerId: "t", ttlMs: 60_000 }))!;
    await commitStage(db.pool, claim, { ok: true });
  }
  if (!o.skipDrawing) {
    const dir = path.join(root, "videos", videoId, "mango");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "events.json"), JSON.stringify({ dur: 8, ev: [], lines: { n01: 1 }, texts: [{ id: "tap", text: "Tap" }] }));
  }
  return videoId;
}
const approve = async (videoId: string) => {
  const live = (await liveGateHash(db.pool, videoId, "video"))!;
  return decideGate(db.pool, queues, await session(), { videoId, gate: "video", seenHash: live.hash, seenVersions: versionsKey(live.versions), note: undefined, captionsChecked: true }, "approve", { root });
};
const versions = async (mainId: string) => (await db.pool.query<{ video_id: string }>("select video_id from films where source_video_id = $1", [mainId])).rows;

describe("approving a finished film that asked for another language", () => {
  it("makes that language's film from the approved plan, with no voice or hook of its own, and starts it", async () => {
    const main = await finishedFilm();
    expect(await approve(main)).toMatchObject({ ok: true });
    const [made] = await versions(main);
    const film = (await loadFilm(db.pool, made!.video_id))!;
    expect(film).toMatchObject({ sourceVideoId: main, also: [], limitInr: 400 });
    expect(film.brief).toMatchObject({ lang: "ta", style: "cartoon-world", source: { videoId: main } });
    expect(film.brief).not.toHaveProperty("voice");
    expect(film.brief).not.toHaveProperty("hook");
    expect(film.brief).not.toHaveProperty("checkPictures");
    expect(film.seed).toMatchObject({ treatment: "# Treatment", texts: { tap: "Tap" }, turns: null });
    expect(JSON.stringify(film.seed!.lines)).toContain("No flame here.");
    expect(film.state).toMatchObject({ done: [], reviewFrames: false });
    expect((await db.pool.query("select language, kind from videos where id = $1", [made!.video_id])).rows[0]).toEqual({ language: "ta", kind: "mango" });
    expect(started.length).toBeGreaterThan(0);
  });

  it("makes the language film of an Anything in 3D film too: same look, no subject pick of its own", async () => {
    const main = await finishedFilm({ style: "anything-3d" });
    expect(await approve(main)).toMatchObject({ ok: true });
    const [made] = await versions(main);
    const film = (await loadFilm(db.pool, made!.video_id))!;
    expect(film.brief).toMatchObject({ lang: "ta", style: "anything-3d", source: { videoId: main } });
    expect(film.seed).toMatchObject({ texts: { tap: "Tap" } });
    expect(needsSubject(film)).toBe(false);
  });

  it("makes it once, however many times the approval is sent", async () => {
    const main = await finishedFilm();
    await approve(main);
    await approve(main); // refused: already approved
    expect(await versions(main)).toHaveLength(1);
  });

  it("sends the film to the channel that was asked for while it is connected, and to none once it is not", async () => {
    await ensureChannel(db.ownerPool, "UCtamil");
    const kept = await finishedFilm({ also: [{ lang: "ta", channelId: "UCtamil" }] });
    await approve(kept);
    expect((await db.pool.query("select channel_id from videos where id = $1", [(await versions(kept))[0]!.video_id])).rows[0]).toEqual({ channel_id: "UCtamil" });
    await db.ownerPool.query("update youtube_channels set status = 'needs_reconnect' where channel_id = 'UCtamil'");
    const gone = await finishedFilm({ also: [{ lang: "ta", channelId: "UCtamil" }] });
    await approve(gone);
    expect((await db.pool.query("select channel_id from videos where id = $1", [(await versions(gone))[0]!.video_id])).rows[0]).toEqual({ channel_id: null });
  });

  it("makes nothing for a film that asked for nothing, or that is not a Cartoon World film (a style the extra language is not made for)", async () => {
    const plain = await finishedFilm({ also: [] });
    await approve(plain);
    expect(await versions(plain)).toEqual([]);
    const flat = await finishedFilm({ style: "whiteboard" });
    await approve(flat);
    expect(await versions(flat)).toEqual([]);
  });

  it("makes nothing when the owner has not approved the film (a send-back or a stale approval)", async () => {
    const main = await finishedFilm();
    const live = (await liveGateHash(db.pool, main, "video"))!;
    const r = await decideGate(db.pool, queues, await session(), { videoId: main, gate: "video", seenHash: "0".repeat(64), seenVersions: versionsKey(live.versions), note: undefined, captionsChecked: true }, "approve", { root });
    expect(r.ok).toBe(false);
    expect(await versions(main)).toEqual([]);
  });

  it("an old film with no label words saved still makes its language film, with no labels to change", async () => {
    const main = await finishedFilm({ skipDrawing: true });
    await approve(main);
    const [made] = await versions(main);
    expect((await loadFilm(db.pool, made!.video_id))!.seed!.texts).toEqual({});
  });
});
