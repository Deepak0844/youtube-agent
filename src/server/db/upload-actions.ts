import type pg from "pg";
import { actorProblem, ACTOR_REASON, type GateActor } from "@/server/core/approvals";
import { canonicalJson, sha256Hex } from "@/server/core/content-hash";
import { publishAtProblem, publishLeadProblem, visibilityProblem, type Visibility } from "@/server/core/publish-rules";
import type { Keyring } from "@/server/core/vault-crypto";
import type { UploadQueue } from "@/server/queue/job-queue";
import { recordAudit } from "./audit";
import { getSetting } from "./settings";
import { CHECKED_NOT_FOUND_SQL, CONTINUE_WAIT_MIN, finishUpload, isUnclearReason, UNCLEAR_COOLDOWN_MIN, unclearCleared } from "./uploads";
import { addContent, latestContent } from "./videos";
import { progressLine } from "@/server/core/upload-progress-text";
import { getAccessToken, reserveQuota, type GoogleHttp } from "./youtube-channels";

// The owner's three publish actions besides the gate itself: choose visibility/schedule/channel, ask YouTube whether an
// unclear upload is live, and ask for a failed upload to be sent again. None of them sends a byte: a re-send is only a
// request (upload_log `retry_requested`) that the worker honours after the full job-time checks.

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const PUBLIC_PHRASE = "public";
export type Result = { ok: true; message: string } | { ok: false; message: string };
const no = (message: string): Result => ({ ok: false, message });

export interface PublishChoice {
  visibility: Visibility;
  /** UTC instant string or null */
  publishAt: string | null;
  /** YouTube channel id of a connected channel */
  channelId: string;
  /** what the owner typed for a public choice */
  typed?: string;
}

/**
 * Owner session only. Saves visibility, schedule and channel as a NEW metadata version (and the video's channel), so any
 * earlier publish approval stops counting. Public needs the channel's allow-public switch, the kill switch off and the typed word.
 */
export async function savePublishChoice(db: pg.Pool, videoId: string, c: PublishChoice, actor: GateActor): Promise<Result> {
  if (actorProblem(actor)) return no(ACTOR_REASON);
  const vp = visibilityProblem(c.visibility);
  if (vp) return no(vp);
  const publishAt = c.publishAt ?? null;
  const ap = publishAtProblem(publishAt);
  if (ap) return no(ap);
  if (publishAt !== null && c.visibility !== "private") return no("a scheduled time works only with private: choose private, or remove the time");
  const v = await db.query<{ status: string; channel_id: string | null }>("select status, channel_id from videos where id = $1", [videoId]);
  if (!v.rows[0]) return no("That video was not found.");
  if (!["active", "waiting"].includes(v.rows[0].status)) return no("This video is no longer in production.");
  const ch = (await db.query<{ status: string; allow_public: boolean }>("select status, allow_public from youtube_channels where channel_id = $1", [c.channelId])).rows[0];
  if (!ch || ch.status !== "connected") return no("Choose a channel that is connected and confirmed (Settings, Channels).");
  if (c.visibility === "public") {
    if (!ch.allow_public) return no("Public is switched off for this channel. Turn on Allow public in Settings, Channels, or choose private or unlisted.");
    if ((await getSetting(db, "policy.allow_public")) !== true) return no("Public publishing is switched off in settings (allow public); choose private or unlisted.");
    if ((await getSetting(db, "uploads.kill_switch")) !== false) return no("Uploads are switched off (kill switch), so public is not available.");
    if (c.typed?.trim().toLowerCase() !== PUBLIC_PHRASE) return no(`Type the word ${PUBLIC_PHRASE} to choose public.`);
  }
  if (publishAt !== null) {
    const now = Number((await db.query<{ ms: string }>("select (extract(epoch from clock_timestamp()) * 1000)::bigint::text as ms")).rows[0]!.ms);
    const lead = publishLeadProblem(publishAt, now);
    if (lead) return no("Pick a time at least 60 minutes from now.");
  }
  const prev = await latestContent(db, videoId, "metadata");
  if (!prev || !isObj(prev.body) || typeof prev.body.title !== "string") return no("Save the upload details first (YouTube tab).");
  const at = publishAt === null ? null : new Date(publishAt).toISOString();
  const same = prev.body.visibility === c.visibility && (prev.body.publish_at ?? null) === at && v.rows[0].channel_id === c.channelId;
  if (!same) {
    // channel first, then the metadata version: both change the publish hash, so a half-applied choice still voids an approval
    if (v.rows[0].channel_id !== c.channelId) await db.query("update videos set channel_id = $2, updated_at = now() where id = $1", [videoId, c.channelId]);
    const body = { ...prev.body, visibility: c.visibility, publish_at: at };
    await addContent(db, videoId, "metadata", { body, sha256: sha256Hex(canonicalJson(body)), producedBy: null });
  }
  await recordAudit(db, "publish.choice_saved", { videoId, sessionId: actor.sessionId, visibility: c.visibility, publishAt: at, channelId: c.channelId, changed: !same });
  return { ok: true, message: same ? "Nothing changed." : "Saved. A publish approval you gave earlier no longer counts: approve again." };
}

interface FailedRow { id: string; video_id: string; channel_id: string | null; status: string; youtube_id: string | null; failure_reason: string | null; attempt: number; started_ms: string | null; finished_text: string | null; ended_ms: string | null; row_id: string | null }
async function failedRow(db: pg.Pool, uploadId: string): Promise<FailedRow | undefined> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uploadId)) return undefined;
  return (await db.query<FailedRow>(
    `select u.id, u.video_id, u.channel_id, u.status, u.youtube_id, u.failure_reason, u.attempt, (extract(epoch from u.started_at) * 1000)::bigint::text as started_ms, u.finished_at::text as finished_text, (extract(epoch from clock_timestamp() - u.finished_at) * 1000)::bigint::text as ended_ms,
            (select c.id from youtube_channels c where c.channel_id = u.channel_id) as row_id
       from uploads u where u.id = $1`, [uploadId])).rows[0];
}

/**
 * Owner session only. For an UNCLEAR failed upload (bytes may have reached YouTube): looks in the channel's own uploads list for a
 * video with the approved title made since this attempt began. Found: records the video id (late success). Not found: records
 * `checked_not_found`, which is what allows a re-send. Reads only; never uploads.
 */
export async function checkOnYoutube(db: pg.Pool, ring: Keyring | (() => Keyring), http: GoogleHttp, uploadId: string, actor: GateActor): Promise<Result> {
  if (actorProblem(actor)) return no(ACTOR_REASON);
  const r = await failedRow(db, uploadId);
  if (!r || r.status !== "upload_failed" || r.youtube_id !== null || !isUnclearReason(r.failure_reason) || !r.row_id) return no("There is nothing to check for this upload.");
  // The title that was actually sent (recorded just before the first byte), not whatever the details say now.
  const sentTitle = (await db.query<{ event: string }>("select event from upload_log where upload_id = $1 and event like 'sent_title: %' order by id desc limit 1", [uploadId])).rows[0]?.event;
  const title = sentTitle ? sentTitle.slice("sent_title: ".length) : null;
  if (!title) return no("This upload never got as far as sending a title, so there is nothing to look for.");
  const tok = await getAccessToken(db, ring, http, r.row_id);
  if (!tok.ok) return no("Could not sign in to YouTube for this channel. Reconnect it, or look in YouTube Studio yourself.");
  const auth = { headers: { authorization: `Bearer ${tok.accessToken}` } };
  let items: Array<{ snippet?: { title?: unknown; resourceId?: { videoId?: unknown }; publishedAt?: unknown; channelId?: unknown } }> = [];
  try {
    if (!(await reserveQuota(db, "channels.list")) || !(await reserveQuota(db, "playlistItems.list"))) return no("Not enough YouTube quota left today to check. Look in YouTube Studio yourself.");
    const ch = await http("https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true", auth);
    const cj = ch.ok ? ((await ch.json()) as { items?: Array<{ id?: unknown; contentDetails?: { relatedPlaylists?: { uploads?: unknown } } }> }) : null;
    const mine = cj?.items?.find((i) => i.id === r.channel_id);
    const list = mine?.contentDetails?.relatedPlaylists?.uploads;
    if (typeof list !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(list)) return no("YouTube did not show this channel's uploads. Look in YouTube Studio yourself.");
    const pl = await http(`https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=${encodeURIComponent(list)}`, auth);
    if (!pl.ok) return no("YouTube did not answer. Look in YouTube Studio yourself.");
    let page = (await pl.json()) as { items?: typeof items; nextPageToken?: unknown };
    items = page.items ?? [];
    // up to three more pages (200 newest uploads in all), each reserved before it is asked for
    for (let n = 0; n < 3 && typeof page.nextPageToken === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(page.nextPageToken); n++) {
      if (!(await reserveQuota(db, "playlistItems.list"))) break;
      const more = await http(`https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=${encodeURIComponent(list)}&pageToken=${encodeURIComponent(page.nextPageToken)}`, auth);
      if (!more.ok) break;
      page = (await more.json()) as typeof page;
      items = items.concat(page.items ?? []);
    }
  } catch {
    return no("Could not reach YouTube. Look in YouTube Studio yourself.");
  }
  // From when this upload's YouTube session was first opened: a continue moves started_at but the video may be older.
  const opened = (await db.query<{ ms: string | null }>("select (extract(epoch from min(at)) * 1000)::bigint::text as ms from upload_log where upload_id = $1 and event = 'session_opened'", [uploadId])).rows[0]?.ms ?? null;
  const from = opened !== null ? Math.min(Number(opened), r.started_ms ? Number(r.started_ms) : Infinity) : r.started_ms ? Number(r.started_ms) : NaN;
  const since = Number.isFinite(from) ? from - 10 * 60_000 : 0;
  const hit = items.find((i) => i.snippet?.title === title && typeof i.snippet?.resourceId?.videoId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(i.snippet.resourceId.videoId) && (!Number.isFinite(since) || Date.parse(String(i.snippet?.publishedAt)) >= since));
  if (hit) {
    const id = hit.snippet!.resourceId!.videoId as string;
    const done = await finishUpload(db, uploadId, r.attempt, { kind: "uploaded", youtubeId: id });
    await recordAudit(db, "upload.checked", { uploadId, sessionId: actor.sessionId, outcome: done ? "found" : "found_not_recorded", youtubeId: id });
    return done ? { ok: true, message: "Found it on YouTube. The upload is marked as done." } : no("Found a matching video but could not record it. Open YouTube Studio.");
  }
  if (r.ended_ms === null || Number(r.ended_ms) < UNCLEAR_COOLDOWN_MIN * 60_000) return no(`Not found yet, but it is too soon to say. YouTube may still be finishing this upload: check again ${UNCLEAR_COOLDOWN_MIN} minutes after it stopped.`);
  // Record "not found" only if the row is still the very failure this check started from (same attempt, same end time, still
  // failed): a double click, a re-send or a late success in between must not clear anything. Cooldown: Google may still be finishing a request.
  const ins = await db.query(
    `insert into upload_log (upload_id, event, at)
     select id, 'checked_not_found: attempt=' || attempt::text, clock_timestamp() from uploads
      where id = $1 and status = 'upload_failed' and attempt = $2 and youtube_id is null and finished_at::text = $3
        and finished_at <= clock_timestamp() - interval '${UNCLEAR_COOLDOWN_MIN} minutes'`,
    [uploadId, r.attempt, r.finished_text],
  );
  if (ins.rowCount !== 1) return no("This upload changed while it was being checked. Look at the Uploads list again.");
  await recordAudit(db, "upload.checked", { uploadId, sessionId: actor.sessionId, outcome: "not_found" });
  return { ok: true, message: "No matching video in the channel's recent uploads. Look in YouTube Studio too; if it is not there, you can send it again." };
}

/**
 * Owner session only. A clearly failed upload may be sent again; an UNCLEAR one only after "Check on YouTube" found nothing. This
 * writes the request and queues the job; the worker re-runs every job-time check and decides.
 */
export async function requestRetry(db: pg.Pool, queue: Pick<UploadQueue, "enqueueUpload">, uploadId: string, actor: GateActor): Promise<Result> {
  if (actorProblem(actor)) return no(ACTOR_REASON);
  const r = await failedRow(db, uploadId);
  if (!r || r.status !== "upload_failed" || r.youtube_id !== null) return no("This upload cannot be sent again.");
  if (isUnclearReason(r.failure_reason)) {
    if (!(await unclearCleared(db, uploadId))) return no("Check on YouTube first (at least 15 minutes after it stopped). This upload may already be live.");
  }
  await db.query("insert into upload_log (upload_id, event) values ($1, $2)", [uploadId, `retry_requested: session=${actor.sessionId}`]);
  await recordAudit(db, "upload.retry_requested", { uploadId, sessionId: actor.sessionId, unclear: isUnclearReason(r.failure_reason) });
  try {
    await queue.enqueueUpload(uploadId);
  } catch {
    return no("The upload queue is not reachable right now. Try again in a minute.");
  }
  return { ok: true, message: "Queued. The uploader will check everything again before it sends." };
}

/** SQL (alias u = uploads): an unclear failure whose saved YouTube session still exists, ended at least CONTINUE_WAIT_MIN ago. */
const CAN_CONTINUE_SQL = `u.status = 'upload_failed' and u.youtube_id is null and u.finished_at <= clock_timestamp() - interval '${CONTINUE_WAIT_MIN} minutes'
  and exists (select 1 from secrets s where s.name = 'youtube.upload.' || u.id::text || '.session')`;

/**
 * Owner session only. Continues an UNCLEAR upload on its saved YouTube session: the worker asks YouTube how much it holds
 * and goes on from there (or records the video if YouTube already made it). No "Check on YouTube" needed, because a
 * continue can never open a new session. Writes the request and queues the job; the worker re-runs every job-time check.
 */
export async function requestContinue(db: pg.Pool, queue: Pick<UploadQueue, "enqueueUpload">, uploadId: string, actor: GateActor): Promise<Result> {
  if (actorProblem(actor)) return no(ACTOR_REASON);
  const r = await failedRow(db, uploadId);
  if (!r || r.status !== "upload_failed" || r.youtube_id !== null || !isUnclearReason(r.failure_reason)) return no("This upload cannot be continued.");
  if (r.ended_ms === null || Number(r.ended_ms) < CONTINUE_WAIT_MIN * 60_000) return no(`Wait ${CONTINUE_WAIT_MIN} minutes after the upload stopped, then continue it.`);
  const ok = (await db.query(`select 1 from uploads u where u.id = $1 and ${CAN_CONTINUE_SQL}`, [uploadId])).rowCount === 1;
  if (!ok) return no("YouTube no longer has this upload. Check on YouTube, then send it again.");
  await db.query("insert into upload_log (upload_id, event) values ($1, $2)", [uploadId, `continue_requested: session=${actor.sessionId}`]);
  await recordAudit(db, "upload.continue_requested", { uploadId, sessionId: actor.sessionId });
  try {
    await queue.enqueueUpload(uploadId);
  } catch {
    return no("The upload queue is not reachable right now. Try again in a minute.");
  }
  return { ok: true, message: "Queued. The uploader will ask YouTube how much it has and go on from there." };
}

export interface UploadListRow {
  id: string;
  videoId: string;
  topic: string;
  status: "publish_approved" | "uploading" | "uploaded" | "upload_failed";
  /** a failure that may still be live on YouTube */
  unclear: boolean;
  /** an unclear failure that "Check on YouTube" has already searched without finding the video */
  checkedNotFound: boolean;
  reason: string | null;
  channelTitle: string | null;
  visibility: string | null;
  publishAt: string | null;
  youtubeId: string | null;
  /** what YouTube reported back when it differs from what was approved */
  keptPrivate: boolean;
  bytesSent: number;
  bytesTotal: number | null;
  createdAt: string;
  /** an unclear failure that can be continued on its saved YouTube session */
  canContinue: boolean;
  /** bytes per second since sending last (re)started; null until 10 s of data or when not uploading */
  speedBps: number | null;
  /** seconds left at that speed; null with speedBps */
  etaSec: number | null;
  /** while uploading after a drop: until when it keeps trying (ISO); null otherwise */
  retryUntil: string | null;
  /** the progress line for the screen (see upload-progress-text), worked out with the database clock; null when none */
  progressText: string | null;
}

/** Speed since sending last (re)started, and time left; hidden until there are 10 seconds of data, and when not uploading. */
function speedOf(r: { status: string; speed_secs: number | null; speed_from_bytes: string | null; bytes_sent: string; bytes_total: string | null; retry_until: string | null }) {
  const off = { speedBps: null, etaSec: null, retryUntil: r.retry_until };
  if (r.status !== "uploading" || r.speed_secs === null || r.speed_from_bytes === null || r.speed_secs < 10) return off;
  const speed = (Number(r.bytes_sent) - Number(r.speed_from_bytes)) / r.speed_secs;
  if (!(speed > 0)) return off;
  const left = r.bytes_total === null ? null : Math.max(0, Number(r.bytes_total) - Number(r.bytes_sent)) / speed;
  return { speedBps: Math.round(speed), etaSec: left === null ? null : Math.round(left), retryUntil: r.retry_until };
}

export async function listUploads(db: pg.Pool, limit = 50): Promise<UploadListRow[]> {
  const { rows } = await db.query(
    `select u.id, u.video_id, v.topic, u.status, u.failure_reason, u.youtube_id, u.bytes_sent::text, u.bytes_total::text, u.created_at::text,
            c.title as channel_title,
            (select m.body from video_content m where m.video_id = u.video_id and m.kind = 'metadata' order by m.version desc limit 1) as meta,
            exists (select 1 from upload_log l where l.upload_id = u.id and l.event like 'privacy_mismatch:%') as kept_private,
            exists (select 1 from upload_log l where l.upload_id = u.id and ${CHECKED_NOT_FOUND_SQL}) as checked,
            (${CAN_CONTINUE_SQL}) as can_continue,
            (extract(epoch from clock_timestamp() - u.speed_from_at))::float8 as speed_secs, u.speed_from_bytes::text,
            case when u.status = 'uploading' then u.retry_until::text end as retry_until,
            (extract(epoch from clock_timestamp()) * 1000)::float8 as now_ms
       from uploads u join videos v on v.id = u.video_id left join youtube_channels c on c.channel_id = u.channel_id
      order by u.created_at desc, u.id limit $1`,
    [limit],
  );
  return rows.map((r) => {
    const meta = isObj(r.meta) ? r.meta : {};
    const row = {
      id: r.id, videoId: r.video_id, topic: r.topic, status: r.status, unclear: r.status === "upload_failed" && r.youtube_id === null && isUnclearReason(r.failure_reason),
      checkedNotFound: r.checked, reason: r.failure_reason, channelTitle: r.channel_title,
      visibility: typeof meta.visibility === "string" ? meta.visibility : null, publishAt: typeof meta.publish_at === "string" ? meta.publish_at : null,
      youtubeId: r.youtube_id, keptPrivate: r.kept_private, bytesSent: Number(r.bytes_sent), bytesTotal: r.bytes_total === null ? null : Number(r.bytes_total), createdAt: r.created_at,
      canContinue: isUnclearReason(r.failure_reason) && r.can_continue === true,
      ...speedOf(r),
    };
    return { ...row, progressText: progressLine(row, Number(r.now_ms)) };
  });
}
