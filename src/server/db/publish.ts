import type pg from "pg";
import { actorProblem, ACTOR_REASON, type GateActor } from "@/server/core/approvals";
import { metadataProblem, publishPolicyProblem, visibilityProblem, type Visibility } from "@/server/core/publish-rules";
import { channelUploadProblem } from "@/server/core/channel-safety";
import { approvalDetailsProblem, validateUploadDetails } from "@/server/core/upload-details";
import { evidenceVerificationProblem } from "@/server/core/evidence-edit";
import { uuidv7 } from "@/server/core/ids";
import { APPROVAL_SESSION_VALID_SQL, approvalState, approveGateWith, readSnapshot, type ContentVersions } from "@/server/db/approvals";
import { recordAudit } from "@/server/db/audit";
import { getSetting } from "@/server/db/settings";
import type { Policy } from "@/server/core/policy";
import { loadPolicy } from "@/server/db/policy-file";
import type { UploadCaps } from "@/server/core/upload-rules";
import type { UploadTarget } from "@/server/providers/uploader";
import type { UploadQueue } from "@/server/queue/job-queue";
import { hashStoredFile, openStoredFile, StoredFileError } from "@/server/storage/hash-file";
import { storageRoot } from "@/server/storage/paths";

// Publish approval and the facts an upload job must re-prove (Task 21, ADR 0004). Two entry points:
//   approvePublish    owner session only; ONE transaction under the video lock: hash re-check, policy, file bytes, upload row.
//   readUploadTarget  job time: reads approval + content in ONE repeatable-read snapshot, then hashes the real file.
// The job payload is only an upload id; every other fact is read here. Nothing here starts an upload.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH_RE = /^[0-9a-f]{64}$/;
const MAX_CHANNEL = 200;
const short = (h: string) => h.slice(0, 12);

export type ApprovePublishResult = { ok: true; approvalId: string; uploadId: string; queued: boolean } | { ok: false; reason: string };
export interface PublishArgs {
  videoId: string;
  seenHash: string;
  visibility: Visibility;
  publishAt: string | null;
  channelId: string;
  actor: GateActor;
}

const refuse = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
const CANCELLED = "this video is no longer in production";

/** A video that was cancelled, finished or failed publishes nothing, whatever approvals or upload rows it still has. */
async function videoIsLive(db: pg.PoolClient | pg.Pool, videoId: string): Promise<boolean> {
  const r = await db.query("select 1 from videos where id = $1 and status in ('active','waiting')", [videoId]);
  return r.rowCount === 1;
}

async function sessionIsLive(db: pg.PoolClient, sessionId: string): Promise<boolean> {
  const r = await db.query(
    "select 1 from sessions where id = $1 and revoked_at is null and expires_at > clock_timestamp() and absolute_expires_at > clock_timestamp()",
    [sessionId],
  );
  return r.rowCount === 1;
}
const dbNowMs = async (db: pg.PoolClient): Promise<number> => Number((await db.query<{ ms: string }>("select (extract(epoch from clock_timestamp()) * 1000)::bigint::text as ms")).rows[0]!.ms);
/** The settings and sibling approvals the policy needs, read one after another on the caller's client. */
// `thumbnail: false` skips the thumbnail rule: the recheck inside the start transaction and before the LAST chunk must not let a new
// thumbnail card stop a video upload that is already running (the thumbnail is checked at approval and at job start).
async function policyFacts(client: pg.PoolClient, videoId: string, opts: { thumbnail?: boolean } = {}) {
  const allowPublic = await getSetting(client, "policy.allow_public");
  const requireEvidence = await getSetting(client, "policy.require_evidence");
  const videoApproved = (await approvalState(client, videoId, "video")).approved;
  const evidenceApproved = (await approvalState(client, videoId, "evidence")).approved;
  // A long video goes out with its approved thumbnail (set right after the upload), so the thumbnail must be approved first.
  const thumbnailRequired = opts.thumbnail !== false && (await client.query<{ format: string }>("select format from videos where id = $1", [videoId])).rows[0]?.format === "long";
  const thumbnailApproved = thumbnailRequired ? (await approvalState(client, videoId, "thumbnail")).approved : false;
  return { allowPublic, requireEvidence, videoApproved, evidenceApproved, thumbnailRequired, thumbnailApproved, nowMs: await dbNowMs(client) };
}
/**
 * Kill switch, cutover, and the connected channel's own switches (production, allow public). Read on the caller's client at
 * approval time, at job time and again inside the start transaction. A channel id with no channel row is refused.
 */
async function channelSafetyProblem(client: pg.PoolClient, visibility: unknown, channelId: string | null): Promise<string | null> {
  const killSwitch = await getSetting(client, "uploads.kill_switch");
  const cutoverDone = await getSetting(client, "youtube.cutover_done");
  const row = channelId === null ? undefined : (await client.query<{ production: boolean; allow_public: boolean; status: string }>("select production, allow_public, status from youtube_channels where channel_id = $1", [channelId])).rows[0];
  return channelUploadProblem({ killSwitch, cutoverDone, visibility, channel: row ? { production: row.production, allowPublic: row.allow_public, status: row.status } : null });
}

/** The upload limits for a channel: the base caps, tightened (never loosened) by the channel's own numbers and the policy quota budget. */
export async function channelCaps(db: pg.Pool | pg.PoolClient, channelId: string, base: UploadCaps, policy: Policy = loadPolicy()): Promise<UploadCaps> {
  const r = (await db.query<{ n: number; h: number }>("select max_uploads_per_day as n, min_hours_between_uploads as h from youtube_channels where channel_id = $1", [channelId])).rows[0];
  if (!r) return base;
  return {
    ...base,
    maxPerDay: Math.min(base.maxPerDay, r.n),
    minSpacingMs: Math.max(base.minSpacingMs, r.h * 3_600_000),
    dailyQuotaUnits: Math.min(base.dailyQuotaUnits, policy.quotaBudget),
  };
}
const fileProblem = (e: unknown): string => (e instanceof StoredFileError ? `the video file cannot be used: ${e.message}` : "the video file cannot be read");

/**
 * The owner approves exactly what was shown: hash, visibility, schedule and channel. In one transaction (and under the
 * video lock) it re-checks the hash, the policy (kill switch, evidence, video approval, 60-minute lead), that the session
 * is real and unexpired, and that the file's real bytes match the stored sha256; then writes the approval and the
 * `publish_approved` upload row together. The job is enqueued after commit; a failed enqueue leaves `queued: false`
 * (the approval stands; `requeueUpload` re-sends it). Refuses; never throws for a refusal.
 */
export async function approvePublish(db: pg.Pool, queue: Pick<UploadQueue, "enqueueUpload">, a: PublishArgs, opts: { root?: string } = {}): Promise<ApprovePublishResult> {
  if (actorProblem(a?.actor)) return refuse(ACTOR_REASON);
  if (typeof a.videoId !== "string" || !UUID_RE.test(a.videoId)) return refuse("video not found");
  if (typeof a.seenHash !== "string" || !HASH_RE.test(a.seenHash)) return refuse("this changed while you were looking; review again");
  if (visibilityProblem(a.visibility)) return refuse("visibility must be private, unlisted or public");
  if (typeof a.channelId !== "string" || a.channelId.trim() === "" || a.channelId.length > MAX_CHANNEL) return refuse("choose a channel before publishing");
  const root = opts.root ?? storageRoot();
  const sessionId = a.actor.sessionId;

  // The real bytes are hashed BEFORE the transaction (a big file must not hold the video lock). Under the lock the guard
  // binds only this digest: it must belong to the very video version that is still the newest, and match its stored sha.
  const pre = await readSnapshot(db, a.videoId, "publish");
  if (pre === "no_video") return refuse("video not found");
  if (!pre.live.ok) return refuse(pre.live.reason);
  if (pre.live.hash !== a.seenHash) return refuse("this changed while you were looking; review again");
  const preVideo = pre.inputs.content.video;
  if (!preVideo || preVideo.filePath == null || !pre.versions.video) return refuse("the video file cannot be used: it is not a stored file");
  let preFile: { sha256: string; bytes: number };
  try {
    preFile = await hashStoredFile(root, preVideo.filePath);
  } catch (e) {
    return refuse(fileProblem(e));
  }
  if (preFile.sha256 !== preVideo.sha256) return refuse("the video file on disk is not the file that was reviewed; render it again");
  const preVersionId = pre.versions.video.id;

  const res = await approveGateWith(db, { videoId: a.videoId, gate: "publish", seenHash: a.seenHash, actor: a.actor }, {
    async guard(client, snap) {
      if (!(await sessionIsLive(client, sessionId))) return ACTOR_REASON;
      if (!(await videoIsLive(client, a.videoId))) return CANCELLED;
      const meta = snap.inputs.content.metadata;
      const video = snap.inputs.content.video;
      if (!meta || !video) return "nothing to approve yet";
      const problem = metadataProblem(meta.body) ?? approvalDetailsProblem(meta.body);
      if (problem) return problem;
      const body = meta.body as Record<string, unknown>;
      // What the owner saw must be what is stored; the hash already covers these, so a mismatch is a caller bug or a replay.
      if (body.visibility !== a.visibility || (body.publish_at ?? null) !== (a.publishAt ?? null) || snap.inputs.channelId !== a.channelId) {
        return "the visibility, schedule or channel does not match what is stored; review again";
      }
      const prior = await client.query<{ status: string; approval_hash: string | null }>("select status, approval_hash from uploads where video_id = $1", [a.videoId]);
      if (prior.rows.some((r) => r.status !== "publish_approved" || r.approval_hash === snap.live.hash)) {
        return "an upload for this video is already approved, running or finished; check the queue before approving again";
      }
      const policy = publishPolicyProblem({ visibility: body.visibility, publishAt: body.publish_at ?? null, ...(await policyFacts(client, a.videoId)), phase: "approve" });
      if (policy) return policy;
      // require_evidence: besides the sign-off, claim-based evidence must carry an owner verification made for these exact claims.
      const story = (await client.query<{ shape: string | null }>("select brief->>'shape' as shape from films where video_id = $1", [a.videoId])).rows[0]?.shape === "story";
      const unverified = evidenceVerificationProblem(await getSetting(client, "policy.require_evidence"), snap.inputs.content.evidence?.body, { story });
      if (unverified) return unverified;
      const safety = await channelSafetyProblem(client, body.visibility, a.channelId);
      if (safety) return safety;
      if (snap.versions.video?.id !== preVersionId || video.sha256 !== preFile.sha256) return "the video changed while it was being checked; review again";
      return null;
    },
    async after(client, { approvalId, snap }) {
      const uploadId = uuidv7();
      const video = snap.inputs.content.video!;
      await client.query(
        "insert into uploads (id, video_id, status, approval_hash, file_sha, channel_id) values ($1, $2, 'publish_approved', $3, $4, $5)",
        [uploadId, a.videoId, snap.live.hash, video.sha256, a.channelId],
      );
      const meta = snap.inputs.content.metadata!.body as Record<string, unknown>;
      await recordAudit(client, "publish.approved", {
        videoId: a.videoId, approvalId, uploadId, hashPrefix: short(snap.live.hash), fileShaPrefix: short(video.sha256),
        versions: snap.versions, visibility: meta.visibility, publishAt: meta.publish_at ?? null, sessionId,
      });
      return { uploadId };
    },
  });
  if (!res.ok) return res;
  let queued = true;
  try {
    await queue.enqueueUpload(res.extra.uploadId);
  } catch {
    queued = false;
  }
  return { ok: true, approvalId: res.approvalId, uploadId: res.extra.uploadId, queued };
}

/** Sends the job again for an approved upload that never reached the queue. Only `publish_approved` rows; a no-op otherwise. */
export async function requeueUpload(db: pg.Pool, queue: Pick<UploadQueue, "enqueueUpload">, uploadId: string): Promise<boolean> {
  if (typeof uploadId !== "string" || !UUID_RE.test(uploadId)) return false;
  const r = await db.query("select 1 from uploads u join videos v on v.id = u.video_id where u.id = $1 and u.status = 'publish_approved' and v.status in ('active','waiting')", [uploadId]);
  if (r.rowCount !== 1) return false;
  await queue.enqueueUpload(uploadId);
  return true;
}

/**
 * Runs INSIDE the start transaction (after the video row is share-locked, which waits for a decision in flight, and the
 * upload rows are locked). Re-reads the derived approval and the policy on that connection, so a send-back, a content
 * rewrite or allow_public=false that committed after readUploadTarget still stops the start.
 */
export async function recheckPublishStart(q: pg.PoolClient, row: { videoId: string; approvalHash: string }): Promise<"approval_changed" | "policy" | null> {
  if (!(await videoIsLive(q, row.videoId))) return "policy";
  const state = await approvalState(q, row.videoId, "publish");
  if (!state.approved || state.hash !== row.approvalHash) return "approval_changed";
  const s = await readSnapshot(q, row.videoId, "publish");
  const meta = s === "no_video" ? undefined : s.inputs.content.metadata;
  if (s === "no_video" || !s.live.ok || s.live.hash !== state.hash || !meta || metadataProblem(meta.body)) return "approval_changed";
  const body = meta.body as Record<string, unknown>;
  const problem = publishPolicyProblem({ visibility: body.visibility, publishAt: body.publish_at ?? null, ...(await policyFacts(q, row.videoId, { thumbnail: false })), phase: "upload" });
  if (problem) return "policy";
  return (await channelSafetyProblem(q, body.visibility, s.inputs.channelId)) ? "policy" : null;
}

export type TargetRefusal = "not_found" | "not_publish_approved" | "approval_changed" | "approval_session_invalid" | "policy" | "file_changed" | "no_channel";
export interface VerifiedTarget {
  uploadId: string;
  approvalId: string;
  /** The live approval hash (never taken from the job payload or the upload row). */
  approvalHash: string;
  /** sha256 of the file's real bytes, read just now and equal to the stored sha of the approved video version. */
  fileSha: string;
  versions: ContentVersions;
  target: UploadTarget;
}
export type TargetResult = { ok: true; value: VerifiedTarget } | { ok: false; reason: TargetRefusal; detail?: string };

/**
 * Job time. One REPEATABLE READ snapshot reads the upload row, the derived approval (approvalState), the content versions
 * it covers, the approving session, the policy settings and the metadata; so the hash, version ids and file path all
 * belong to one moment. The real file is then hashed and must equal the stored sha256 of THAT version.
 */
export async function readUploadTarget(db: pg.Pool, uploadId: string, opts: { root?: string; /** a human-requested retry reads an `upload_failed` row */ status?: "publish_approved" | "upload_failed"; /** a re-send is bound to the session that asked for it (live now), not to the original approving session */ retrySessionId?: string } = {}): Promise<TargetResult> {
  if (typeof uploadId !== "string" || !UUID_RE.test(uploadId)) return { ok: false, reason: "not_found" };
  const root = opts.root ?? storageRoot();
  const client = await db.connect();
  let snap;
  try {
    await client.query("begin isolation level repeatable read read only");
    const up = (await client.query<{ video_id: string; status: string; channel_id: string | null }>("select video_id, status, channel_id from uploads where id = $1", [uploadId])).rows[0];
    if (!up) return { ok: false, reason: "not_found" };
    if (up.status !== (opts.status ?? "publish_approved")) return { ok: false, reason: "not_publish_approved" };
    if (up.channel_id === null) return { ok: false, reason: "no_channel" };
    if (!(await videoIsLive(client, up.video_id))) return { ok: false, reason: "policy", detail: CANCELLED };
    const state = await approvalState(client, up.video_id, "publish");
    if (!state.approved) return { ok: false, reason: "approval_changed" };
    const s = await readSnapshot(client, up.video_id, "publish");
    if (s === "no_video" || !s.live.ok || s.live.hash !== state.hash) return { ok: false, reason: "approval_changed" };
    const meta = s.inputs.content.metadata;
    const video = s.inputs.content.video;
    if (!meta || !video || video.filePath == null || metadataProblem(meta.body) || s.inputs.channelId !== up.channel_id) return { ok: false, reason: "approval_changed" };
    const ap = (await client.query<{ id: string; content_hash: string; valid: boolean }>(
      `select a.id, a.content_hash,
              ${APPROVAL_SESSION_VALID_SQL} as valid
         from approvals a where a.video_id = $1 and a.gate = 'publish' and a.decision = 'approved' order by a.seq desc limit 1`,
      [up.video_id],
    )).rows[0];
    if (!ap || ap.content_hash !== state.hash) return { ok: false, reason: "approval_changed" };
    // APPROVAL_SESSION_VALID_SQL is evaluated as of the approval's decided_at, so it does not go stale the next day: it is kept
    // for a re-send too. A re-send ALSO needs the session that asked for it to be live now.
    if (!ap.valid) return { ok: false, reason: "approval_session_invalid" };
    if (opts.retrySessionId !== undefined && !(await sessionIsLive(client, opts.retrySessionId))) return { ok: false, reason: "approval_session_invalid" };
    const body = meta.body as Record<string, unknown>;
    const policy = publishPolicyProblem({ visibility: body.visibility, publishAt: body.publish_at ?? null, ...(await policyFacts(client, up.video_id)), phase: "upload" });
    if (policy) return { ok: false, reason: "policy", detail: policy };
    const safety = await channelSafetyProblem(client, body.visibility, up.channel_id);
    if (safety) return { ok: false, reason: "policy", detail: safety };
    const details = validateUploadDetails(meta.body);
    const chRow = (await client.query<{ id: string }>("select id from youtube_channels where channel_id = $1", [up.channel_id])).rows[0];
    if (!details.ok || !chRow) return { ok: false, reason: "approval_changed" };
    snap = { up, state, video, body, approvalId: ap.id, channelId: up.channel_id, channelRowId: chRow.id, details: details.value };
    await client.query("commit");
  } finally {
    // Every early return above leaves the read-only snapshot open: end it before the connection goes back to the pool,
    // or the next user of this connection would run inside a stale read-only transaction. (A no-op after commit.)
    await client.query("rollback").catch(() => undefined);
    client.release();
  }
  // Outside the transaction (file IO can be slow). The content rows are append-only for the app role, so the version
  // id fixed in the snapshot still names the same path and sha256.
  let h;
  try {
    h = await hashStoredFile(root, snap.video.filePath!);
  } catch (e) {
    return { ok: false, reason: "file_changed", detail: fileProblem(e) };
  }
  if (h.sha256 !== snap.video.sha256) return { ok: false, reason: "file_changed", detail: "the file bytes do not match the reviewed version" };
  return {
    ok: true,
    value: {
      uploadId, approvalId: snap.approvalId, approvalHash: snap.state.hash, fileSha: h.sha256, versions: snap.state.versions,
      target: {
        videoId: snap.up.video_id, filePath: snap.video.filePath!, fileSha256: h.sha256, bytes: h.bytes, channelId: snap.channelId, channelRowId: snap.channelRowId,
        details: { title: snap.details.title, description: snap.details.description, tags: snap.details.tags, categoryId: snap.details.category_id, language: snap.details.language, madeForKids: snap.details.made_for_kids, synthetic: snap.details.synthetic_content },
        visibility: snap.body.visibility as Visibility, publishAt: (snap.body.publish_at ?? null) as string | null,
        // A real upload can take far longer than the 10-minute default read timer: allow hours.
        open: () => openStoredFile(root, snap.video.filePath!, { sha256: h.sha256, bytes: h.bytes }, { timeoutMs: 6 * 3600_000 }),
        // Read-only recheck the uploader runs right before the final chunk (the point of no return).
        preFinal: async () => {
          const c = await db.connect();
          try {
            return await recheckPublishStart(c, { videoId: snap.up.video_id, approvalHash: snap.state.hash });
          } finally {
            c.release();
          }
        },
      },
    },
  };
}
