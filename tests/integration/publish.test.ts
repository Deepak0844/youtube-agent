import { createHash } from "node:crypto";
import { addVerifiedEvidence, metaBody } from "../support/publishable";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256Hex } from "@/server/core/content-hash";
import { uuidv7 } from "@/server/core/ids";
import { UPLOAD_CAPS } from "@/server/core/publish-rules";
import { approveGate, liveGateHash, sendBack } from "@/server/db/approvals";
import { createPool } from "@/server/db/pool";
import { approvePublish, readUploadTarget, recheckPublishStart, requeueUpload } from "@/server/db/publish";
import { hashStoredFile } from "@/server/storage/hash-file";
import { setSetting } from "@/server/db/settings";
import { markStalled } from "@/server/db/uploads";
import { addContent, createVideoRow } from "@/server/db/videos";
import { createJobQueue, type UploadQueue } from "@/server/queue/job-queue";
import { createFakeUploader } from "@/server/providers/uploader/fake";
import type { Uploader } from "@/server/providers/uploader";
import { startRuntime } from "@/worker/runtime";
import { handlePublishUpload } from "@/worker/stages/publish-upload";
import { randomBytes } from "node:crypto";
import { makeKeyring } from "@/server/core/vault-crypto";
import { saveOwnGoogleApp } from "@/server/db/google-app";
import { putSecret } from "@/server/db/vault";
import { checkOnYoutube, listUploads, requestContinue, requestRetry, savePublishChoice } from "@/server/db/upload-actions";
import { youtubeStore } from "@/server/db/youtube-store";
import { createYouTubeUploader } from "@/server/providers/uploader/youtube";
import type { GoogleHttp } from "@/server/db/youtube-channels";
import { withTestDb, type TestDb } from "../support/db";
import { ensureChannel } from "../support/channel-fixture";
import { waitFor } from "./helpers/stage-env";

let db: TestDb;
let root: string;
beforeAll(async () => {
  db = await withTestDb();
});
beforeEach(async () => {
  await db.reset();
  root = mkdtempSync(path.join(tmpdir(), "publish-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
afterAll(async () => {
  await db?.stop();
});

const sha = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");
const FUTURE = () => new Date(Date.now() + 3 * 3600_000).toISOString();
const queue = () => ({ enqueueUpload: vi.fn(async (id: string) => `upload.${id}`) }) as unknown as UploadQueue & { enqueueUpload: ReturnType<typeof vi.fn> };

async function newSession(opts: { expiresInMs?: number; revoked?: boolean } = {}): Promise<string> {
  const id = uuidv7();
  await db.pool.query(
    `insert into sessions (id, token_hash, expires_at, absolute_expires_at, revoked_at)
     values ($1, $2, clock_timestamp() + ($3::bigint * interval '1 millisecond'), clock_timestamp() + interval '7 days', case when $4 then clock_timestamp() else null end)`,
    [id, `t-${id}`, String(opts.expiresInMs ?? 3600_000), opts.revoked ?? false],
  );
  return id;
}

interface Seed {
  videoId: string;
  sessionId: string;
  videoPath: string;
  videoBytes: Buffer;
}
async function seed(o: { visibility?: string; publishAt?: string | null; approveEvidence?: boolean; approveVideo?: boolean; channel?: string | null; long?: boolean } = {}): Promise<Seed> {
  const v = await createVideoRow(db.pool, { format: o.long ? "long" : "short", kind: "collage", language: "en", topic: "t", channelId: o.channel === undefined ? "UC-test" : o.channel, ...(o.long ? { lengthMinMinutes: 3, lengthMaxMinutes: 8 } : {}) });
  if (o.channel !== null) await ensureChannel(db.pool, o.channel ?? "UC-test", { allowPublic: true });
  const videoBytes = Buffer.from(`video-bytes-${v.id}`);
  const videoPath = `videos/${v.id}/final.mp4`;
  mkdirSync(path.join(root, "videos", v.id), { recursive: true });
  writeFileSync(path.join(root, videoPath), videoBytes);
  await addContent(db.pool, v.id, "video", { filePath: videoPath, sha256: sha(videoBytes) });
  await addVerifiedEvidence(db.pool, v.id);
  await addContent(db.pool, v.id, "metadata", { body: metaBody({ visibility: o.visibility, publishAt: o.publishAt }), sha256: sha256Hex("meta") });
  const sessionId = await newSession();
  const actor = { kind: "session", sessionId } as const;
  if (o.approveVideo !== false) await approveGate(db.pool, { videoId: v.id, gate: "video", seenHash: (await liveGateHash(db.pool, v.id, "video"))!.hash, actor });
  if (o.approveEvidence !== false) await approveGate(db.pool, { videoId: v.id, gate: "evidence", seenHash: (await liveGateHash(db.pool, v.id, "evidence"))!.hash, actor });
  return { videoId: v.id, sessionId, videoPath, videoBytes };
}

async function approve(s: Seed, over: Partial<Parameters<typeof approvePublish>[2]> = {}, q = queue()) {
  const seenHash = (await liveGateHash(db.pool, s.videoId, "publish"))!.hash;
  const res = await approvePublish(
    db.pool,
    q,
    { videoId: s.videoId, seenHash, visibility: "private", publishAt: null, channelId: "UC-test", actor: { kind: "session", sessionId: s.sessionId }, ...over },
    { root },
  );
  return { res, q };
}
async function approved(o: Parameters<typeof seed>[0] = {}, over: Partial<Parameters<typeof approvePublish>[2]> = {}) {
  const s = await seed(o);
  const { res, q } = await approve(s, over);
  if (!res.ok) throw new Error(`fixture approval refused: ${res.reason}`);
  return { s, uploadId: res.uploadId, q };
}
const run = (uploadId: string, uploader: Uploader, afterRead?: () => Promise<void>) => handlePublishUpload(db.pool, { uploader, root, caps: { ...UPLOAD_CAPS }, afterRead }, uploadId);
/** The upload must not start, the uploader must not be called, the row must stay publish_approved, and the audit must name the reason. */
async function refusedWith(uploadId: string, reason: string, afterRead?: () => Promise<void>) {
  const up = createFakeUploader();
  expect(await run(uploadId, up, afterRead)).toEqual({ started: false });
  expect(up.totalCalls()).toBe(0);
  expect((await row(uploadId)).status).toBe("publish_approved");
  const refusals = (await auditOf("upload.refused")).filter((r) => r.detail.uploadId === uploadId);
  expect(refusals.at(-1)?.detail.reason).toBe(reason);
}
const row = async (id: string) => (await db.pool.query("select * from uploads where id = $1", [id])).rows[0];
const count = async (t: string) => Number((await db.pool.query(`select count(*) c from ${t}`)).rows[0].c);
const auditOf = async (prefix: string) => (await db.pool.query("select event, detail from audit_log where event like $1 order by id", [`${prefix}%`])).rows;
const allowPublic = (on: boolean) => setSetting(db.pool, "policy.allow_public", on, { actor: "session" });

describe("approvePublish", () => {
  it("approves a private publish, writes the upload row bound to the hash and file sha, and enqueues once after commit", async () => {
    const s = await seed();
    const live = (await liveGateHash(db.pool, s.videoId, "publish"))!;
    const { res, q } = await approve(s);
    expect(res).toMatchObject({ ok: true, queued: true });
    const u = await row((res as { uploadId: string }).uploadId);
    expect(u).toMatchObject({ status: "publish_approved", approval_hash: live.hash, file_sha: sha(s.videoBytes), channel_id: "UC-test", video_id: s.videoId });
    expect(q.enqueueUpload).toHaveBeenCalledTimes(1);
    expect(q.enqueueUpload).toHaveBeenCalledWith(u.id);
  });

  it("public_visibility_is_refused_while_allow_public_is_off", async () => {
    const s = await seed({ visibility: "public" });
    const { res, q } = await approve(s, { visibility: "public" });
    expect(res).toMatchObject({ ok: false, reason: expect.stringMatching(/public/i) });
    expect(await count("uploads")).toBe(0);
    expect(await count("approvals where gate = 'publish'")).toBe(0);
    expect(q.enqueueUpload).not.toHaveBeenCalled();
    await allowPublic(true);
    expect((await approve(s, { visibility: "public" })).res.ok).toBe(true);
  });

  it("unlisted_does_not_need_the_kill_switch", async () => {
    const s = await seed({ visibility: "unlisted" });
    expect((await approve(s, { visibility: "unlisted" })).res.ok).toBe(true);
  });

  it("require_evidence_blocks_publish_until_evidence_is_signed_off", async () => {
    const s = await seed({ approveEvidence: false });
    const first = await approve(s);
    expect(first.res).toMatchObject({ ok: false, reason: expect.stringMatching(/evidence/i) });
    expect(await count("uploads")).toBe(0);
    await approveGate(db.pool, { videoId: s.videoId, gate: "evidence", seenHash: (await liveGateHash(db.pool, s.videoId, "evidence"))!.hash, actor: { kind: "session", sessionId: s.sessionId } });
    expect((await approve(s)).res.ok).toBe(true);
  });

  it("evidence_check_can_be_switched_off_only_by_the_policy_value_false", async () => {
    const s = await seed({ approveEvidence: false });
    await setSetting(db.pool, "policy.require_evidence", false, { actor: "session" });
    expect((await approve(s)).res.ok).toBe(true);
  });

  it("the_video_gate_must_be_approved_first", async () => {
    const s = await seed({ approveVideo: false });
    expect((await approve(s)).res).toMatchObject({ ok: false, reason: expect.stringMatching(/video/i) });
  });

  it("publish_at_less_than_60_minutes_ahead_is_refused", async () => {
    const soon = new Date(Date.now() + 30 * 60_000).toISOString();
    const s = await seed({ publishAt: soon });
    expect((await approve(s, { publishAt: soon })).res).toMatchObject({ ok: false, reason: expect.stringMatching(/60 minutes/) });
    const later = FUTURE();
    const s2 = await seed({ publishAt: later });
    expect((await approve(s2, { publishAt: later })).res.ok).toBe(true);
  });

  it("the_visibility_channel_and_time_the_owner_saw_must_match_what_is_stored", async () => {
    const s = await seed({ visibility: "private" });
    expect((await approve(s, { visibility: "unlisted" })).res.ok).toBe(false);
    expect((await approve(s, { channelId: "UC-other" })).res.ok).toBe(false);
    expect((await approve(s, { publishAt: FUTURE() })).res.ok).toBe(false);
    expect(await count("uploads")).toBe(0);
  });

  it("a_stale_hash_is_refused_and_nothing_is_written", async () => {
    const s = await seed();
    const { res } = await approve(s, { seenHash: "0".repeat(64) });
    expect(res.ok).toBe(false);
    expect(await count("uploads")).toBe(0);
  });

  it("human_gate_rule_nothing_approves_verifies_or_publishes_without_the_owner", async () => {
    const s = await seed();
    const real = s.sessionId;
    const expired = await newSession({ expiresInMs: -1000 });
    const revoked = await newSession({ revoked: true });
    const bad = [
      { kind: "token", sessionId: real },
      { kind: "job", sessionId: real },
      { kind: "system", sessionId: real },
      { kind: "session" },
      { kind: "session", sessionId: "not-a-uuid" },
      { kind: "session", sessionId: uuidv7() }, // well-formed but no such session
      { kind: "session", sessionId: expired },
      { kind: "session", sessionId: revoked },
      { kind: "session", sessionId: real, extra: 1 },
      null,
      undefined,
      "session",
    ];
    for (const actor of bad) {
      const { res, q } = await approve(s, { actor: actor as never });
      expect(res.ok, JSON.stringify(actor)).toBe(false);
      expect(q.enqueueUpload).not.toHaveBeenCalled();
    }
    expect(await count("uploads")).toBe(0);
    expect(await count("approvals where gate = 'publish'")).toBe(0);
    // the job runner has no path to start an upload that was never approved: no row, nothing to start
    const up = createFakeUploader();
    expect(await run(uuidv7(), up)).toEqual({ started: false });
    expect(up.totalCalls()).toBe(0);
  });

  it("the_file_bytes_must_match_the_stored_sha_at_approval", async () => {
    const s = await seed();
    writeFileSync(path.join(root, s.videoPath), "swapped after render");
    expect((await approve(s)).res).toMatchObject({ ok: false, reason: expect.stringMatching(/file/i) });
    expect(await count("uploads")).toBe(0);
  });

  it("a_missing_file_a_traversal_path_and_a_symlink_out_of_storage_are_refused", async () => {
    const s = await seed();
    rmSync(path.join(root, s.videoPath));
    expect((await approve(s)).res.ok).toBe(false);
    const outside = path.join(tmpdir(), `outside-${uuidv7()}`);
    writeFileSync(outside, s.videoBytes);
    try {
      symlinkSync(outside, path.join(root, s.videoPath));
      expect((await approve(s)).res.ok).toBe(false);
    } finally {
      rmSync(outside, { force: true });
    }
    const t = await createVideoRow(db.pool, { format: "short", kind: "collage", language: "en", topic: "t", channelId: "UC-test" });
    await addContent(db.pool, t.id, "video", { filePath: "../../etc/passwd", sha256: sha256Hex("x") });
    await addContent(db.pool, t.id, "evidence", { filePath: "e/1.pdf", sha256: sha256Hex("e") });
    await addContent(db.pool, t.id, "metadata", { body: { visibility: "private", publish_at: null }, sha256: sha256Hex("m") });
    expect(await liveGateHash(db.pool, t.id, "publish")).not.toBeNull(); // the hash alone does not look at disk
    const r = await approvePublish(db.pool, queue(), { videoId: t.id, seenHash: (await liveGateHash(db.pool, t.id, "publish"))!.hash, visibility: "private", publishAt: null, channelId: "UC-test", actor: { kind: "session", sessionId: s.sessionId } }, { root });
    expect(r.ok).toBe(false);
  });

  it("a_second_approval_is_refused_while_an_upload_is_pending_or_has_run", async () => {
    const { s } = await approved();
    expect((await approve(s)).res).toMatchObject({ ok: false, reason: expect.stringMatching(/already/i) });
    expect(await count("uploads")).toBe(1);
  });

  it("audits_the_approval_id_the_hash_prefix_and_the_content_versions", async () => {
    const s = await seed();
    const { res } = await approve(s);
    if (!res.ok) throw new Error(res.reason);
    const [a] = await auditOf("publish.approved");
    const live = (await liveGateHash(db.pool, s.videoId, "publish"))!;
    expect(a.detail).toMatchObject({ videoId: s.videoId, approvalId: res.approvalId, uploadId: res.uploadId, hashPrefix: live.hash.slice(0, 12), visibility: "private", sessionId: s.sessionId });
    expect(a.detail.versions.video).toEqual({ id: live.versions.video!.id, version: 1 });
    expect(Object.keys(a.detail.versions).sort()).toEqual(["evidence", "metadata", "video"]);
  });

  it("an_enqueue_failure_after_commit_keeps_the_approval_and_can_be_requeued_by_id", async () => {
    const s = await seed();
    const q = queue();
    q.enqueueUpload.mockRejectedValueOnce(new Error("redis down"));
    const { res } = await approve(s, {}, q);
    expect(res).toMatchObject({ ok: true, queued: false });
    const id = (res as { uploadId: string }).uploadId;
    expect(await requeueUpload(db.pool, q, id)).toBe(true);
    expect(q.enqueueUpload).toHaveBeenCalledTimes(2);
    expect(await requeueUpload(db.pool, q, uuidv7())).toBe(false);
  });
});

describe("handlePublishUpload", () => {
  it("uploads_the_approved_file_once_with_the_fake_uploader_and_audits_what_was_bound", async () => {
    const { s, uploadId } = await approved();
    const up = createFakeUploader();
    expect(await run(uploadId, up)).toEqual({ started: true });
    const u = await row(uploadId);
    expect(u).toMatchObject({ status: "uploaded", youtube_id: `fake-${uploadId}` });
    expect(up.totalCalls()).toBe(1);
    const [a] = await auditOf("upload.started");
    const live = (await liveGateHash(db.pool, s.videoId, "publish"))!;
    expect(a.detail).toMatchObject({ uploadId, videoId: s.videoId, hashPrefix: live.hash.slice(0, 12), fileShaPrefix: sha(s.videoBytes).slice(0, 12) });
    expect(a.detail.approvalId).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.detail.versions.video.id).toBe(live.versions.video!.id);
  });

  it("changing_the_video_voids_the_publish_approval_and_blocks_a_queued_upload", async () => {
    const { s, uploadId } = await approved();
    const next = Buffer.from("a different cut");
    writeFileSync(path.join(root, "videos", s.videoId, "v2.mp4"), next);
    await addContent(db.pool, s.videoId, "video", { filePath: `videos/${s.videoId}/v2.mp4`, sha256: sha(next) });
    const up = createFakeUploader();
    expect(await run(uploadId, up)).toEqual({ started: false });
    expect(up.totalCalls()).toBe(0);
    expect((await row(uploadId)).status).toBe("publish_approved");
    expect((await auditOf("upload.refused"))[0].detail).toMatchObject({ uploadId, reason: "approval_changed" });
  });

  it("changing_the_metadata_or_the_channel_blocks_a_queued_upload", async () => {
    const a = await approved();
    await addContent(db.pool, a.s.videoId, "metadata", { body: { visibility: "public", publish_at: null }, sha256: sha256Hex("m2") });
    await refusedWith(a.uploadId, "approval_changed");
    const b = await approved();
    await db.ownerPool.query("update videos set channel_id = 'UC-other' where id = $1", [b.s.videoId]);
    await refusedWith(b.uploadId, "approval_changed");
  });

  it("file_bytes_swapped_after_approval_block_the_upload_even_though_the_database_still_matches", async () => {
    const { s, uploadId } = await approved();
    writeFileSync(path.join(root, s.videoPath), "tampered on disk");
    await refusedWith(uploadId, "file_changed");
  });

  it("a_missing_file_blocks_the_upload", async () => {
    const { s, uploadId } = await approved();
    rmSync(path.join(root, s.videoPath));
    await refusedWith(uploadId, "file_changed");
  });

  it("the_upload_row_cannot_be_pointed_at_a_different_file_than_the_approved_one", async () => {
    const { uploadId } = await approved();
    await db.ownerPool.query("update uploads set file_sha = $2 where id = $1", [uploadId, sha("something else")]);
    await refusedWith(uploadId, "file_changed");
  });

  it("an_approval_from_a_session_that_never_existed_is_refused_at_job_time", async () => {
    const { uploadId, s } = await approved();
    await db.ownerPool.query("update approvals set session_id = $2 where video_id = $1 and gate = 'publish'", [s.videoId, uuidv7()]);
    await refusedWith(uploadId, "approval_session_invalid");
  });

  it("an_approval_made_in_a_session_that_was_already_revoked_is_refused_at_job_time", async () => {
    const { uploadId, s } = await approved();
    await db.ownerPool.query("update sessions set revoked_at = (select decided_at from approvals where video_id = $1 and gate = 'publish') - interval '1 second' where id = $2", [s.videoId, s.sessionId]);
    await refusedWith(uploadId, "approval_session_invalid");
  });

  it("logging_out_after_approving_does_not_cancel_the_upload", async () => {
    const { uploadId, s } = await approved();
    await db.ownerPool.query("update sessions set revoked_at = clock_timestamp() where id = $1", [s.sessionId]);
    expect(await run(uploadId, createFakeUploader())).toEqual({ started: true });
  });

  it("the_kill_switch_is_checked_again_at_job_time", async () => {
    await allowPublic(true);
    const { uploadId } = await approved({ visibility: "public" }, { visibility: "public" });
    await allowPublic(false);
    await refusedWith(uploadId, "policy");
  });

  it("a_scheduled_time_that_has_already_passed_is_refused_at_job_time", async () => {
    const soon = new Date(Date.now() + 61 * 60_000).toISOString();
    const { s: seeded, uploadId } = await approved({ publishAt: soon }, { publishAt: soon });
    // Move the stored time into the past, then re-point the approval at the new live hash so ONLY the policy can refuse
    // (otherwise the hash change trips approval_changed first and the schedule rule is never reached).
    await db.ownerPool.query("update video_content set body = jsonb_set(body, '{publish_at}', to_jsonb($1::text)) where kind = 'metadata' and video_id = $2", [new Date(Date.now() - 1000).toISOString(), seeded.videoId]);
    const live = (await liveGateHash(db.pool, seeded.videoId, "publish"))!;
    await db.ownerPool.query("update approvals set content_hash = $2 where video_id = $1 and gate = 'publish'", [seeded.videoId, live.hash]);
    await refusedWith(uploadId, "policy");
  });

  describe("H1 races: the start transaction re-reads the live approval and policy", () => {
    it("a_send_back_that_commits_after_the_read_stops_the_start", async () => {
      const { s: v, uploadId } = await approved();
      await refusedWith(uploadId, "approval_changed", async () => {
        const hash = (await liveGateHash(db.pool, v.videoId, "publish"))!.hash;
        const r = await sendBack(db.pool, { videoId: v.videoId, gate: "publish", seenHash: hash, note: "no, redo it", actor: { kind: "session", sessionId: v.sessionId } });
        expect(r.ok).toBe(true);
      });
    });
    it("allow_public_turned_off_after_the_read_stops_the_start", async () => {
      await allowPublic(true);
      const { uploadId } = await approved({ visibility: "public" }, { visibility: "public" });
      await refusedWith(uploadId, "policy", async () => {
        await allowPublic(false);
      });
    });
    it("a_content_rewrite_after_the_read_stops_the_start", async () => {
      const { s: v, uploadId } = await approved();
      await refusedWith(uploadId, "approval_changed", async () => {
        await addContent(db.pool, v.videoId, "metadata", { body: { title: "other", visibility: "private", publish_at: null }, sha256: sha256Hex("rewritten") });
      });
    });
    it("evidence_replaced_after_the_read_stops_the_start", async () => {
      const { s: v, uploadId } = await approved();
      await refusedWith(uploadId, "approval_changed", async () => {
        await addContent(db.pool, v.videoId, "evidence", { filePath: "e/2.pdf", sha256: sha256Hex("evidence-2") });
      });
    });
    it("a_decision_in_flight_is_waited_for_not_raced", async () => {
      // A decision holds the video row FOR UPDATE; the start's FOR SHARE must wait for it and then see its result.
      const { s: v, uploadId } = await approved();
      const hash = (await liveGateHash(db.pool, v.videoId, "publish"))!.hash;
      const holder = await db.pool.connect();
      try {
        await holder.query("begin");
        await holder.query("select id from videos where id = $1 for update", [v.videoId]);
        const up = createFakeUploader();
        const pending = run(uploadId, up);
        await new Promise((r) => setTimeout(r, 400));
        expect((await row(uploadId)).status).toBe("publish_approved");
        await holder.query("insert into approvals (video_id, gate, content_hash, content_versions, decision, note, decided_by, session_id) values ($1,'publish',$2,'{}'::jsonb,'sent_back','changed my mind','session',$3)", [v.videoId, hash, v.sessionId]);
        await holder.query("commit");
        expect(await pending).toEqual({ started: false });
        expect(up.totalCalls()).toBe(0);
      } finally {
        holder.release();
      }
    });
  });

  it("duplicate_upload_delivery_does_nothing", async () => {
    const { uploadId } = await approved();
    const up = createFakeUploader();
    expect(await run(uploadId, up)).toEqual({ started: true });
    expect(await run(uploadId, up)).toEqual({ started: false });
    expect(up.totalCalls()).toBe(1);
    expect((await row(uploadId)).status).toBe("uploaded");
  });

  it("second_publish_approved_to_uploading_transition_is_impossible", async () => {
    const { uploadId } = await approved();
    const up = createFakeUploader();
    const results = await Promise.all(Array.from({ length: 6 }, () => run(uploadId, up)));
    expect(results.filter((r) => r.started)).toHaveLength(1);
    expect(up.totalCalls()).toBe(1);
    expect(await count("upload_log where event = 'started'")).toBe(1);
  });

  it("failed_upload_is_never_retried_automatically", async () => {
    const { uploadId } = await approved();
    const failing: Uploader = { upload: vi.fn(async () => ({ kind: "failed" as const, reason: "rejected by youtube" })) };
    expect(await run(uploadId, failing)).toEqual({ started: true });
    expect((await row(uploadId)).status).toBe("upload_failed");
    expect(await run(uploadId, failing)).toEqual({ started: false });
    expect(await requeueUpload(db.pool, queue(), uploadId)).toBe(false); // only publish_approved rows are requeued
    expect(failing.upload).toHaveBeenCalledTimes(1);
  });

  it("an_uploader_that_throws_after_bytes_leaves_a_studio_first_failure_and_is_not_rerun", async () => {
    const { uploadId } = await approved();
    const boom: Uploader = { upload: vi.fn(async (_id, onProgress) => { await onProgress(10); throw new Error("socket reset"); }) };
    await run(uploadId, boom);
    expect((await row(uploadId)).failure_reason).toMatch(/check YouTube Studio first/);
    await run(uploadId, boom);
    expect(boom.upload).toHaveBeenCalledTimes(1);
  });

  it("late_success_is_recorded", async () => {
    const { uploadId } = await approved();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: Uploader = { upload: async (id, onProgress) => { await onProgress(5); await gate; return { kind: "uploaded", youtubeId: `late-${id}` }; } };
    const pending = run(uploadId, slow);
    await waitFor(async () => Number((await row(uploadId))?.bytes_sent) === 5, "first progress reported");
    await db.ownerPool.query("update uploads set last_progress_at = clock_timestamp() - interval '10 minutes' where id = $1", [uploadId]);
    expect(await markStalled(db.pool, 1000)).toEqual([uploadId]);
    release();
    await pending;
    expect(await row(uploadId)).toMatchObject({ status: "uploaded", youtube_id: `late-${uploadId}` });
    expect(await count("upload_log where event like 'late_success%'")).toBe(1);
  });

  it("the_job_payload_cannot_choose_the_file_or_the_hash_only_the_upload_id_is_read", async () => {
    const { uploadId } = await approved();
    const up = createFakeUploader();
    // extra arguments are ignored: the handler's signature takes the id only
    await (handlePublishUpload as unknown as (...a: unknown[]) => Promise<unknown>)(db.pool, { uploader: up, root, caps: UPLOAD_CAPS }, uploadId, { fileSha: "x", approvalHash: "y", path: "/etc/passwd" });
    expect((await row(uploadId)).status).toBe("uploaded");
  });
});

describe("file reading limits and the uploader contract", () => {
  it("a_fifo_in_place_of_the_video_is_refused_without_hanging", async () => {
    const s = await seed();
    rmSync(path.join(root, s.videoPath));
    const { execFileSync } = await import("node:child_process");
    execFileSync("mkfifo", [path.join(root, s.videoPath)]);
    const t0 = Date.now();
    const r = await approve(s);
    expect(r.res).toMatchObject({ ok: false, reason: expect.stringMatching(/regular file/) });
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it("the_target_stream_delivers_the_approved_bytes_and_fails_if_the_file_changed_after_the_job_time_check", async () => {
    const { s: v, uploadId } = await approved();
    const t = await readUploadTarget(db.pool, uploadId, { root });
    if (!t.ok) throw new Error(t.reason);
    const chunks: Buffer[] = [];
    for await (const c of await t.value.target.open()) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).equals(v.videoBytes)).toBe(true);
    writeFileSync(path.join(root, v.videoPath), "swapped after the check!!");
    await expect((async () => { for await (const c of await t.value.target.open()) void c; })()).rejects.toThrow(/changed after it was approved/);
  });

  it("an_oversized_file_is_refused", async () => {
    writeFileSync(path.join(root, "big.bin"), Buffer.alloc(2048));
    await expect(hashStoredFile(root, "big.bin", { maxBytes: 1024 })).rejects.toThrow(/larger than allowed/);
  });

  it("the_generic_gate_cannot_approve_publish_so_approve_publish_is_the_only_path", async () => {
    const s = await seed();
    const seenHash = (await liveGateHash(db.pool, s.videoId, "publish"))!.hash;
    const r = await approveGate(db.pool, { videoId: s.videoId, gate: "publish", seenHash, actor: { kind: "session", sessionId: s.sessionId } });
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/publish approval/) });
    expect(await count("approvals where gate = 'publish'")).toBe(0);
  });
});

describe("queue redelivery", () => {
  it("a_failed_job_does_not_block_requeueUpload_and_the_row_still_decides", async () => {
    const uq = createJobQueue(db.redisUrl, "uploads", `rq-${process.pid}`);
    try {
      const { uploadId } = await approved();
      let calls = 0;
      const w = uq.startWorker(async () => { calls++; if (calls === 1) throw new Error("worker was stopping"); }, { concurrency: 1 });
      await uq.enqueueUpload(uploadId);
      await waitFor(async () => calls === 1, "first delivery failed");
      await new Promise((r) => setTimeout(r, 300));
      expect(await requeueUpload(db.pool, uq, uploadId)).toBe(true);
      await waitFor(async () => calls === 2, "second delivery after requeue");
      await w.close();
    } finally {
      await uq.close();
    }
  });
});

describe("worker runtime uploads consumer", () => {
  it("consumes_the_uploads_queue_with_the_supplied_uploader_and_finishes_the_upload", async () => {
    const suffix = `pub-${process.pid}`;
    const uq = createJobQueue(db.redisUrl, "uploads", suffix);
    const sq = createJobQueue(db.redisUrl, "stages", suffix);
    const up = createFakeUploader();
    const worker = startRuntime({
      pool: createPool(db.pool.options.connectionString!),
      redisUrl: db.redisUrl,
      log: vi.fn(),
      uploader: up,
      storageRoot: root,
      hooks: { connectQueue: async () => sq, connectUploadQueue: async () => uq },
    });
    try {
      await worker.ready;
      const s = await seed();
      const { res } = await approve(s, {}, uq as never);
      if (!res.ok) throw new Error(res.reason);
      await waitFor(async () => (await row(res.uploadId))?.status === "uploaded", "upload finished via the worker");
      expect(up.totalCalls()).toBe(1);
    } finally {
      await worker.stop();
      await uq.close();
      await sq.close();
    }
  });
});

// ---- Real uploader through the whole job, against a FAKE Google (no network) ----
/** Waits after a drop pass at once on a fake clock, so the 30-minute retry window takes no real time. */
function instantClock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
}
/** A "how much do you have?" question (empty PUT) rather than a piece of the video. */
const isAsk = (init?: RequestInit) => /^bytes \*\//.test(new Headers(init?.headers).get("content-range") ?? "");
describe("youtube upload outcomes through the job", () => {
  const ring = makeKeyring(randomBytes(32).toString("base64"));
  const json = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: h });
  interface Fake { http: GoogleHttp; puts: number; inserts: number }
  function google(o: { final?: () => Response; init?: () => Response; onInit?: () => Promise<void>; throwFinal?: boolean; privacy?: string; playlist?: unknown | (() => Promise<unknown>); ask?: () => Response } = {}): Fake {
    const f: Fake = { puts: 0, inserts: 0, http: async () => json({}) };
    f.http = async (url, init) => {
      if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: "at" });
      if (url.includes("&part=snippet,status")) { f.inserts++; await o.onInit?.(); if (o.init) return o.init(); return json({}, 200, { location: "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=S" }); }
      if (init?.method === "PUT" && isAsk(init)) return o.ask ? o.ask() : json({}, 404); // default: the saved session is gone
      if (init?.method === "PUT") { f.puts++; if (o.throwFinal) throw new TypeError("socket hang up"); return o.final ? o.final() : json({ id: "ytvid1" }); }
      if (url.includes("videos?part=status")) return json({ items: [{ status: { privacyStatus: o.privacy ?? "private" } }] });
      if (url.includes("channels?part=contentDetails")) return json({ items: [{ id: "UC-test", contentDetails: { relatedPlaylists: { uploads: "UUtest" } } }] });
      if (url.includes("playlistItems")) return json((typeof o.playlist === "function" ? await (o.playlist as () => Promise<unknown>)() : o.playlist) ?? { items: [] });
      throw new Error(`unexpected ${url}`);
    };
    return f;
  }
  const uploaderFor = async (f: Fake) => {
    await saveOwnGoogleApp(db.pool, ring, { clientId: "123456789012-abcdefghijklmnopqrstuv12.apps.googleusercontent.com", clientSecret: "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1" });
    await putSecret(db.pool, ring, "tok-uc-test", "1//refresh", { hint: false });
    return createYouTubeUploader({ store: youtubeStore(db.pool, ring), http: f.http, ...instantClock() });
  };
  const actorFor = async () => ({ kind: "session", sessionId: await newSession() }) as const;
  /** Pretend the attempt ended `min` minutes ago (the cooldown is measured from finished_at). */
  const aged = (uploadId: string, min = 20) => db.ownerPool.query("update uploads set finished_at = finished_at - ($2::int * interval '1 minute') where id = $1", [uploadId, min]);

  it("success stores the YouTube id and audits the end", async () => {
    const { uploadId } = await approved();
    const f = google();
    expect(await run(uploadId, await uploaderFor(f))).toEqual({ started: true });
    expect(await row(uploadId)).toMatchObject({ status: "uploaded", youtube_id: "ytvid1" });
    expect((await auditOf("upload.finished")).at(-1)?.detail).toMatchObject({ uploadId, status: "uploaded", youtubeId: "ytvid1" });
    expect(JSON.stringify(await auditOf(""))).not.toContain("upload_id"); // the session address never reaches the audit log
  });

  it("a 5xx after bytes started is unclear: no second send, redelivery does nothing, Retry needs a Studio check", async () => {
    const { uploadId, q } = await approved();
    const f = google({ final: () => json({}, 503) });
    const up = await uploaderFor(f);
    await run(uploadId, up);
    expect(await row(uploadId)).toMatchObject({ status: "upload_failed", youtube_id: null });
    expect((await row(uploadId)).failure_reason).toMatch(/^check YouTube Studio first/);
    expect(await run(uploadId, up)).toEqual({ started: false }); // redelivery
    expect(f.puts).toBe(1);
    expect(f.inserts).toBe(1);
    const actor = await actorFor();
    expect(await requestRetry(db.pool, q, uploadId, actor)).toMatchObject({ ok: false, message: expect.stringMatching(/Check on YouTube first/) });
    expect((await listUploads(db.pool))[0]).toMatchObject({ unclear: true, status: "upload_failed" });
  });

  it("a timeout or socket reset is unclear as well", async () => {
    const { uploadId } = await approved();
    const f = google({ throwFinal: true });
    await run(uploadId, await uploaderFor(f));
    expect((await row(uploadId)).failure_reason).toMatch(/^check YouTube Studio first/);
    expect(f.puts).toBe(1);
  });

  it("Check on YouTube: nothing found allows one human-requested re-send, which re-runs the job-time checks", async () => {
    const { uploadId, q } = await approved();
    await run(uploadId, await uploaderFor(google({ final: () => json({}, 503) })));
    const actor = await actorFor();
    // cooldown: right after the failure nothing can be recorded and no re-send is possible
    expect(await checkOnYoutube(db.pool, ring, google().http, uploadId, actor)).toMatchObject({ ok: false, message: expect.stringMatching(/too soon/) });
    expect(await count(`upload_log where upload_id = '${uploadId}' and event like 'checked_not_found%'`)).toBe(0);
    await aged(uploadId);
    const checked = await checkOnYoutube(db.pool, ring, google().http, uploadId, actor);
    expect(checked).toMatchObject({ ok: true, message: expect.stringMatching(/No matching video/) });
    expect(await requestRetry(db.pool, q, uploadId, actor)).toMatchObject({ ok: true });
    const f2 = google();
    expect(await run(uploadId, await uploaderFor(f2))).toEqual({ started: true });
    expect(await row(uploadId)).toMatchObject({ status: "uploaded", youtube_id: "ytvid1" });
    expect(f2.puts).toBe(1);
    expect(await run(uploadId, await uploaderFor(f2))).toEqual({ started: false });
    expect(f2.puts).toBe(1);
  });

  it("Check on YouTube: a matching video is recorded as the upload's result and no re-send is possible", async () => {
    const { uploadId, q } = await approved();
    await run(uploadId, await uploaderFor(google({ final: () => json({}, 503) })));
    const actor = await actorFor();
    await aged(uploadId);
    const hit = { items: [{ snippet: { title: "t", resourceId: { videoId: "found1" }, publishedAt: new Date().toISOString() } }] };
    expect(await checkOnYoutube(db.pool, ring, google({ playlist: hit }).http, uploadId, actor)).toMatchObject({ ok: true, message: expect.stringMatching(/Found it/) });
    expect(await row(uploadId)).toMatchObject({ status: "uploaded", youtube_id: "found1" });
    expect(await requestRetry(db.pool, q, uploadId, actor)).toMatchObject({ ok: false });
  });

  it("continue_does_not_need_check_on_youtube", async () => {
    const { uploadId, q } = await approved();
    // the last piece gets no clear answer and YouTube does not answer the question for 30 minutes: unclear, session kept
    await run(uploadId, await uploaderFor(google({ final: () => json({}, 503), ask: () => json({}, 503) })));
    expect((await row(uploadId)).failure_reason).toMatch(/^check YouTube Studio first/);
    const actor = await actorFor();
    expect(await requestContinue(db.pool, q, uploadId, actor)).toMatchObject({ ok: false, message: expect.stringMatching(/3 minutes/) });
    await aged(uploadId, 4);
    expect((await listUploads(db.pool))[0]).toMatchObject({ canContinue: true });
    expect(await requestContinue(db.pool, q, uploadId, actor)).toMatchObject({ ok: true });
    const f2 = google({ ask: () => json({ id: "ytvid9" }, 200) });
    expect(await run(uploadId, await uploaderFor(f2))).toEqual({ started: true });
    expect(await row(uploadId)).toMatchObject({ status: "uploaded", youtube_id: "ytvid9", continue_attempts: 1 });
    expect([f2.puts, f2.inserts]).toEqual([0, 0]);
  });

  it("continue_refused_without_saved_session", async () => {
    const { uploadId, q } = await approved();
    await run(uploadId, await uploaderFor(google({ final: () => json({}, 503), ask: () => json({}, 503) })));
    await db.ownerPool.query("delete from secrets where name like 'youtube.upload.%'");
    await aged(uploadId, 10);
    expect((await listUploads(db.pool))[0]).toMatchObject({ canContinue: false });
    expect(await requestContinue(db.pool, q, uploadId, await actorFor())).toMatchObject({ ok: false });
  });

  it("continue_when_youtube_lost_the_session_stays_unclear", async () => {
    const { uploadId, q } = await approved();
    await run(uploadId, await uploaderFor(google({ final: () => json({}, 503), ask: () => json({}, 503) })));
    await aged(uploadId, 4);
    expect(await requestContinue(db.pool, q, uploadId, await actorFor())).toMatchObject({ ok: true });
    const f2 = google(); // the question says: session gone
    await run(uploadId, await uploaderFor(f2));
    expect(await row(uploadId)).toMatchObject({ status: "upload_failed", youtube_id: null });
    expect((await row(uploadId)).failure_reason).toMatch(/^check YouTube Studio first.*no longer has this upload/);
    expect(f2.inserts).toBe(0);
  });

  it("check_on_youtube_after_continue_searches_from_first_session_open", async () => {
    const { uploadId } = await approved();
    await run(uploadId, await uploaderFor(google({ final: () => json({}, 503), ask: () => json({}, 503) })));
    // the session was opened an hour ago; a later continue moved started_at to now
    await db.ownerPool.query("update upload_log set at = clock_timestamp() - interval '60 minutes' where upload_id = $1 and event = 'session_opened'", [uploadId]);
    await db.ownerPool.query("update uploads set started_at = clock_timestamp() - interval '5 minutes' where id = $1", [uploadId]);
    await aged(uploadId);
    const hit = { items: [{ snippet: { title: "t", resourceId: { videoId: "early1" }, publishedAt: new Date(Date.now() - 40 * 60_000).toISOString() } }] };
    expect(await checkOnYoutube(db.pool, ring, google({ playlist: hit }).http, uploadId, await actorFor())).toMatchObject({ ok: true, message: expect.stringMatching(/Found it/) });
  });

  it("list_uploads_speed_eta_and_retry_until", async () => {
    const { uploadId } = await approved();
    await db.ownerPool.query(
      `update uploads set status = 'uploading', started_at = clock_timestamp(), bytes_total = 1000000, bytes_sent = 600000, speed_from_bytes = 100000,
         speed_from_at = clock_timestamp() - interval '100 seconds', retry_until = clock_timestamp() + interval '20 minutes' where id = $1`, [uploadId]);
    const l = (await listUploads(db.pool))[0]!;
    expect(l.speedBps).toBeGreaterThan(4900);
    expect(l.speedBps).toBeLessThan(5100);
    expect(l.etaSec).toBeGreaterThan(75);
    expect(l.etaSec).toBeLessThan(85);
    expect(l.retryUntil).not.toBeNull();
    await db.ownerPool.query("update uploads set status = 'upload_failed', finished_at = clock_timestamp() where id = $1", [uploadId]);
    const f = (await listUploads(db.pool))[0]!;
    expect([f.retryUntil, f.speedBps, f.etaSec]).toEqual([null, null, null]);
  });

  it("list_uploads_hides_speed_for_the_first_10_seconds", async () => {
    const { uploadId } = await approved();
    await db.ownerPool.query(
      `update uploads set status = 'uploading', started_at = clock_timestamp(), bytes_total = 1000000, bytes_sent = 20000, speed_from_bytes = 0,
         speed_from_at = clock_timestamp() - interval '3 seconds' where id = $1`, [uploadId]);
    expect((await listUploads(db.pool))[0]).toMatchObject({ speedBps: null, etaSec: null });
  });

  it("a clear 4xx is a plain failure that the owner may send again without a check", async () => {
    const { uploadId, q } = await approved();
    const f = google({ init: () => json({ error: { errors: [{ reason: "quotaExceeded" }] } }, 403) });
    await run(uploadId, await uploaderFor(f));
    expect(await row(uploadId)).toMatchObject({ status: "upload_failed", failure_reason: "YouTube says the daily quota is used up" });
    expect(await run(uploadId, await uploaderFor(f))).toEqual({ started: false }); // no automatic retry
    expect(f.inserts).toBe(1);
    expect(await requestRetry(db.pool, q, uploadId, await actorFor())).toMatchObject({ ok: true });
    const f2 = google();
    expect(await run(uploadId, await uploaderFor(f2))).toEqual({ started: true });
    expect((await row(uploadId)).status).toBe("uploaded");
  });

  it("a re-send request is refused at job time when the approval no longer stands", async () => {
    const { s, uploadId, q } = await approved();
    await run(uploadId, await uploaderFor(google({ init: () => json({ error: { errors: [{ reason: "forbidden" }] } }, 403) })));
    expect(await requestRetry(db.pool, q, uploadId, await actorFor())).toMatchObject({ ok: true });
    await addContent(db.pool, s.videoId, "metadata", { body: metaBody({ title: "changed" }), sha256: sha256Hex("meta2") });
    const f = google();
    expect(await run(uploadId, await uploaderFor(f))).toEqual({ started: false });
    expect(f.puts).toBe(0);
    expect((await auditOf("upload.retry_refused")).at(-1)?.detail.reason).toBe("approval_changed");
  });

  it("when YouTube kept a different visibility the upload is recorded with that fact, not as a plain success", async () => {
    await allowPublic(true);
    const { uploadId } = await approved({ visibility: "public" }, { visibility: "public" });
    await run(uploadId, await uploaderFor(google({ privacy: "private" })));
    const l = (await listUploads(db.pool))[0]!;
    expect(l).toMatchObject({ status: "uploaded", youtubeId: "ytvid1", keptPrivate: true, visibility: "public" });
  });

  it("the retry job is not honoured without a human request", async () => {
    const { uploadId } = await approved();
    await run(uploadId, await uploaderFor(google({ init: () => json({}, 403) })));
    const f = google();
    expect(await run(uploadId, await uploaderFor(f))).toEqual({ started: false });
    expect((await auditOf("upload.retry_refused")).at(-1)?.detail.reason).toBe("no_human_request");
    expect(f.puts).toBe(0);
  });
});

describe("unclear uploads: cooldown, stall, race, session, recheck", () => {
  const ring = makeKeyring(randomBytes(32).toString("base64"));
  const json = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: h });
  const SESSION_URI = "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=S";
  let puts = 0;
  const http = (o: { final?: () => Response; onInit?: () => Promise<void>; playlist?: () => Promise<unknown> } = {}): GoogleHttp => async (url, init) => {
    if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: "at" });
    if (url.includes("&part=snippet,status")) { await o.onInit?.(); return json({}, 200, { location: SESSION_URI }); }
    if (init?.method === "PUT" && isAsk(init)) return json({}, 404); // the saved session is gone
    if (init?.method === "PUT") { puts++; return o.final ? o.final() : json({ id: "ytvid1" }); }
    if (url.includes("videos?part=status")) return json({ items: [{ status: { privacyStatus: "private" } }] });
    if (url.includes("channels?part=contentDetails")) return json({ items: [{ id: "UC-test", contentDetails: { relatedPlaylists: { uploads: "UUtest" } } }] });
    if (url.includes("playlistItems")) return json((await o.playlist?.()) ?? { items: [] });
    throw new Error(`unexpected ${url}`);
  };
  const upFor = async (h: GoogleHttp) => {
    await saveOwnGoogleApp(db.pool, ring, { clientId: "123456789012-abcdefghijklmnopqrstuv12.apps.googleusercontent.com", clientSecret: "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1" });
    await putSecret(db.pool, ring, "tok-uc-test", "1//refresh", { hint: false });
    return createYouTubeUploader({ store: youtubeStore(db.pool, ring), http: h, ...instantClock() });
  };
  const actorFor = async () => ({ kind: "session", sessionId: await newSession() }) as const;
  const aged = (uploadId: string, min = 20) => db.ownerPool.query("update uploads set finished_at = finished_at - ($2::int * interval '1 minute') where id = $1", [uploadId, min]);
  beforeEach(() => { puts = 0; });

  it("a re-send of an unclear upload is refused at job time without a check made after the cooldown", async () => {
    const { uploadId } = await approved();
    await run(uploadId, await upFor(http({ final: () => json({}, 503) })));
    const sess = (await actorFor()).sessionId;
    // forge the request and an early "not found": the worker still refuses
    await db.ownerPool.query("insert into upload_log (upload_id, event) values ($1, $2)", [uploadId, `retry_requested: session=${sess}`]);
    expect(await run(uploadId, await upFor(http()))).toEqual({ started: false });
    expect((await auditOf("upload.retry_refused")).at(-1)?.detail.reason).toBe("not_checked_on_youtube");
    await db.ownerPool.query("insert into upload_log (upload_id, event) values ($1, 'checked_not_found: attempt=1')", [uploadId]);
    expect(await run(uploadId, await upFor(http()))).toEqual({ started: false }); // logged right after the failure: inside the cooldown
    expect(puts).toBe(1);
  });

  it("a stalled sweep does not touch an upload whose request is still in flight (heartbeat)", async () => {
    const { uploadId } = await approved();
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const slow: GoogleHttp = async (url, init) => (init?.method === "PUT" ? (await hold, http()(url, init)) : http()(url, init));
    await saveOwnGoogleApp(db.pool, ring, { clientId: "123456789012-abcdefghijklmnopqrstuv12.apps.googleusercontent.com", clientSecret: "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1" });
    await putSecret(db.pool, ring, "tok-uc-test", "1//refresh", { hint: false });
    const pending = run(uploadId, createYouTubeUploader({ store: youtubeStore(db.pool, ring), http: slow, heartbeatMs: 20 }));
    await waitFor(async () => Number((await row(uploadId))?.bytes_sent) >= 1, "first progress");
    await db.ownerPool.query("update uploads set last_progress_at = clock_timestamp() - interval '10 minutes' where id = $1", [uploadId]);
    await waitFor(async () => (await db.pool.query("select 1 from uploads where id = $1 and last_progress_at > clock_timestamp() - interval '1 minute'", [uploadId])).rowCount === 1, "heartbeat refreshed progress");
    expect(await markStalled(db.pool, 5 * 60_000)).toEqual([]);
    release();
    await pending;
    expect((await row(uploadId)).status).toBe("uploaded");
  });

  it("an unclear upload cannot be cleared or re-sent inside the cooldown", async () => {
    const { uploadId, q } = await approved();
    await run(uploadId, await upFor(http({ final: () => json({}, 503) })));
    const actor = await actorFor();
    expect(await checkOnYoutube(db.pool, ring, http(), uploadId, actor)).toMatchObject({ ok: false, message: expect.stringMatching(/too soon/) });
    expect(await requestRetry(db.pool, q, uploadId, actor)).toMatchObject({ ok: false });
    expect(puts).toBe(1);
  });

  it("Check on YouTube cannot record 'not found' if the row changed while it was looking (double click, re-send, late success)", async () => {
    const { uploadId } = await approved();
    await run(uploadId, await upFor(http({ final: () => json({}, 503) })));
    await aged(uploadId);
    const actor = await actorFor();
    const changes = http({ playlist: async () => { await db.ownerPool.query("update uploads set status = 'uploading', attempt = 2, finished_at = null where id = $1", [uploadId]); return { items: [] }; } });
    expect(await checkOnYoutube(db.pool, ring, changes, uploadId, actor)).toMatchObject({ ok: false, message: expect.stringMatching(/changed while/) });
    expect(await count(`upload_log where upload_id = '${uploadId}' and event like 'checked_not_found%'`)).toBe(0);
  });

  it("a second 'not found' for an older attempt does not clear a newer failure", async () => {
    const { uploadId } = await approved();
    await run(uploadId, await upFor(http({ final: () => json({}, 503) })));
    await aged(uploadId);
    await db.ownerPool.query("insert into upload_log (upload_id, event) values ($1, 'checked_not_found: attempt=7')", [uploadId]);
    expect((await listUploads(db.pool))[0]).toMatchObject({ unclear: true, checkedNotFound: false });
  });

  it("a next-day re-send works when the original approving session is long gone, bound to the session that asked", async () => {
    const { s, uploadId, q } = await approved();
    await run(uploadId, await upFor(http({ onInit: async () => undefined, final: () => json({}, 503) })));
    await aged(uploadId);
    await db.ownerPool.query("update sessions set revoked_at = clock_timestamp() where id = $1", [s.sessionId]);
    const actor = await actorFor();
    expect(await checkOnYoutube(db.pool, ring, http(), uploadId, actor)).toMatchObject({ ok: true });
    expect(await requestRetry(db.pool, q, uploadId, actor)).toMatchObject({ ok: true });
    expect(await run(uploadId, await upFor(http()))).toEqual({ started: true });
    expect(await row(uploadId)).toMatchObject({ status: "uploaded", youtube_id: "ytvid1" });
  });

  it("a re-send is also refused when the original approval was never session-valid, even with a live requester", async () => {
    const { s, uploadId, q } = await approved();
    await run(uploadId, await upFor(http({ final: () => json({}, 503) })));
    await aged(uploadId);
    const actor = await actorFor();
    await checkOnYoutube(db.pool, ring, http(), uploadId, actor);
    expect(await requestRetry(db.pool, q, uploadId, actor)).toMatchObject({ ok: true });
    // the approving session is made to look revoked BEFORE it decided (what APPROVAL_SESSION_VALID_SQL rejects)
    await db.ownerPool.query("update sessions set revoked_at = (select min(decided_at) from approvals where session_id = $1) - interval '1 second' where id = $1", [s.sessionId]);
    expect(await run(uploadId, await upFor(http()))).toEqual({ started: false });
    expect((await auditOf("upload.retry_refused")).at(-1)?.detail.reason).toBe("approval_session_invalid");
  });

  it("a re-send is refused when the session that asked is no longer live", async () => {
    const { uploadId, q } = await approved();
    await run(uploadId, await upFor(http({ final: () => json({}, 503) })));
    await aged(uploadId);
    const actor = await actorFor();
    expect(await checkOnYoutube(db.pool, ring, http(), uploadId, actor)).toMatchObject({ ok: true });
    expect(await requestRetry(db.pool, q, uploadId, actor)).toMatchObject({ ok: true });
    await db.ownerPool.query("update sessions set revoked_at = clock_timestamp() where id = $1", [actor.sessionId]);
    expect(await run(uploadId, await upFor(http()))).toEqual({ started: false });
    expect((await auditOf("upload.retry_refused")).at(-1)?.detail.reason).toBe("approval_session_invalid");
  });

  it("the approval and switches are rechecked right before the final chunk: a kill switch thrown during the upload stops it cleanly", async () => {
    const { uploadId } = await approved();
    const f = http({ onInit: async () => { await setSetting(db.pool, "uploads.kill_switch", true, { actor: "session" }); } });
    await run(uploadId, await upFor(f));
    expect(puts).toBe(0);
    expect(await row(uploadId)).toMatchObject({ status: "upload_failed", youtube_id: null });
    expect((await row(uploadId)).failure_reason).not.toMatch(/^check YouTube Studio first/);
    expect((await row(uploadId)).failure_reason).toMatch(/switched off|not allowed/);
  });

  it("the approval changing during the upload stops it before the final chunk", async () => {
    const { s, uploadId } = await approved();
    const f = http({ onInit: async () => { await addContent(db.pool, s.videoId, "metadata", { body: metaBody({ title: "edited" }), sha256: sha256Hex("meta3") }); } });
    await run(uploadId, await upFor(f));
    expect(puts).toBe(0);
    expect((await row(uploadId)).failure_reason).toMatch(/approval changed/);
  });

  it("Check matches the title that was SENT, not the details as they are now", async () => {
    const { s, uploadId } = await approved();
    await run(uploadId, await upFor(http({ final: () => json({}, 503) })));
    await aged(uploadId);
    await addContent(db.pool, s.videoId, "metadata", { body: metaBody({ title: "renamed later" }), sha256: sha256Hex("meta4") });
    const hit = { items: [{ snippet: { title: "t", resourceId: { videoId: "found2" }, publishedAt: new Date().toISOString() } }] };
    expect(await checkOnYoutube(db.pool, ring, http({ playlist: async () => hit }), uploadId, await actorFor())).toMatchObject({ ok: true, message: expect.stringMatching(/Found it/) });
    expect((await row(uploadId)).youtube_id).toBe("found2");
  });
});

describe("savePublishChoice", () => {
  const choiceFor = async (o: { allowPublic?: boolean } = {}) => {
    const s = await seed();
    if (o.allowPublic === false) await db.ownerPool.query("update youtube_channels set allow_public = false");
    return { s, actor: { kind: "session", sessionId: s.sessionId } as const };
  };
  const base = { visibility: "private" as const, publishAt: null, channelId: "UC-test" };

  it("public needs the channel switch, the kill switch off and the typed word", async () => {
    const { s, actor } = await choiceFor({ allowPublic: false });
    expect(await savePublishChoice(db.pool, s.videoId, { ...base, visibility: "public", typed: "public" }, actor)).toMatchObject({ ok: false, message: expect.stringMatching(/switched off for this channel/) });
    await db.ownerPool.query("update youtube_channels set allow_public = true");
    expect(await savePublishChoice(db.pool, s.videoId, { ...base, visibility: "public", typed: "public" }, actor)).toMatchObject({ ok: false, message: expect.stringMatching(/allow public/) });
    await allowPublic(true);
    expect(await savePublishChoice(db.pool, s.videoId, { ...base, visibility: "public" }, actor)).toMatchObject({ ok: false, message: expect.stringMatching(/Type the word/) });
    await setSetting(db.pool, "uploads.kill_switch", true, { actor: "session" });
    expect(await savePublishChoice(db.pool, s.videoId, { ...base, visibility: "public", typed: "public" }, actor)).toMatchObject({ ok: false, message: expect.stringMatching(/kill switch/) });
    await setSetting(db.pool, "uploads.kill_switch", false, { actor: "session" });
    expect(await savePublishChoice(db.pool, s.videoId, { ...base, visibility: "public", typed: "public" }, actor)).toMatchObject({ ok: true });
    expect((await auditOf("publish.choice_saved")).at(-1)?.detail).toMatchObject({ visibility: "public", channelId: "UC-test" });
  });

  it("a schedule needs private and at least 60 minutes of lead; the choice voids an earlier approval", async () => {
    const { s, actor } = await choiceFor();
    const at = new Date(Date.now() + 3 * 3600_000).toISOString();
    expect(await savePublishChoice(db.pool, s.videoId, { ...base, visibility: "unlisted", publishAt: at }, actor)).toMatchObject({ ok: false, message: expect.stringMatching(/only with private/) });
    expect(await savePublishChoice(db.pool, s.videoId, { ...base, publishAt: new Date(Date.now() + 20 * 60_000).toISOString() }, actor)).toMatchObject({ ok: false, message: expect.stringMatching(/60 minutes/) });
    const before = (await liveGateHash(db.pool, s.videoId, "publish"))!.hash;
    expect(await savePublishChoice(db.pool, s.videoId, { ...base, publishAt: at }, actor)).toMatchObject({ ok: true });
    expect((await liveGateHash(db.pool, s.videoId, "publish"))!.hash).not.toBe(before);
  });

  it("only a connected channel can be chosen, and only by the owner's session", async () => {
    const { s, actor } = await choiceFor();
    expect(await savePublishChoice(db.pool, s.videoId, { ...base, channelId: "UC-nobody" }, actor)).toMatchObject({ ok: false });
    await db.ownerPool.query("update youtube_channels set status = 'needs_reconnect'");
    expect(await savePublishChoice(db.pool, s.videoId, base, actor)).toMatchObject({ ok: false });
    expect(await savePublishChoice(db.pool, s.videoId, base, { kind: "system" } as never)).toMatchObject({ ok: false });
  });
});

describe("long videos and their thumbnail", () => {
  const card = async (s: Seed, text: string) => {
    const rel = `videos/${s.videoId}/thumb-${text}.png`;
    writeFileSync(path.join(root, rel), text);
    await addContent(db.pool, s.videoId, "thumbnail", { filePath: rel, sha256: sha(Buffer.from(text)) });
  };
  const approveCard = async (s: Seed) =>
    approveGate(db.pool, { videoId: s.videoId, gate: "thumbnail", seenHash: (await liveGateHash(db.pool, s.videoId, "thumbnail"))!.hash, actor: { kind: "session", sessionId: s.sessionId } });

  it("refuses the publish approval until the thumbnail is approved", async () => {
    const s = await seed({ long: true });
    const first = await approve(s);
    expect(first.res).toMatchObject({ ok: false });
    expect(JSON.stringify(first.res)).toMatch(/approve the thumbnail/);
    await card(s, "c1");
    await approveCard(s);
    expect((await approve(s)).res).toMatchObject({ ok: true });
  });

  it("a new card after approving stops the job at its start, but never a running upload's last-piece check", async () => {
    const s = await seed({ long: true });
    await card(s, "c1");
    await approveCard(s);
    const { res } = await approve(s);
    if (!res.ok) throw new Error("fixture");
    const hash = (await liveGateHash(db.pool, s.videoId, "publish"))!.hash;
    await card(s, "c2"); // the thumbnail approval is void now
    const c = await db.pool.connect();
    try {
      expect(await recheckPublishStart(c, { videoId: s.videoId, approvalHash: hash })).toBeNull();
    } finally {
      c.release();
    }
    expect(await readUploadTarget(db.pool, res.uploadId, { root })).toMatchObject({ ok: false, reason: "policy" });
  });
});
