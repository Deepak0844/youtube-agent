// The real YouTube uploader: Data API v3 resumable upload. Money/publish path, so the outcome rules are strict:
//   - A clear rejection (HTTP 4xx from Google, nothing finalised) returns `failed` with a plain reason: a human may retry.
//   - After the first byte is allowed to leave (we report 1 byte of progress BEFORE the first chunk), ANY unclear end
//     (timeout, socket reset, 5xx, 408, a lost or unreadable final answer) THROWS. The upload job then records "check YouTube
//     Studio first" and nothing ever re-sends on its own.
//   - The final chunk is sent only after the approved file was read to its end and its hash and length matched. A swapped
//     file therefore never completes a video (the session is left unfinished) and is a clear `failed`.
//   - Only `target.open()` is read. All HTTP goes through the injected `http` (default: safeFetch, indirect mode).
// Secrets: the access token and the session URI are never put in an error message, an audit row or a log. The session URI is
// kept in the vault so a human-triggered "check" can look for the video; nothing resumes it automatically.
import { quotaCost, type QuotaCall } from "@/server/core/youtube-oauth";
import type { AccessResult, GoogleHttp } from "@/server/db/youtube-channels";
import { FILE_CHANGED_MESSAGE, StoredFileError } from "@/server/storage/hash-file";
import { safeFetch } from "@/server/net/safe-fetch";
import type { ProgressNote } from "@/server/db/uploads";
import type { Uploader, UploadOutcome, UploadTarget } from "./index";

const API = "https://www.googleapis.com";
const INIT_URL = `${API}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`;
const SESSION_PREFIX = `${API}/upload/youtube/v3/videos?`;
const THUMB_URL = `${API}/upload/youtube/v3/thumbnails/set?uploadType=media&videoId=`;
/** YouTube's limit for a custom thumbnail. */
export const THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024;
const THUMB_REASONS: Record<string, string> = {
  forbidden: "YouTube refused: custom thumbnails need a verified channel (verify it in YouTube Studio)",
  invalidImage: "YouTube refused the picture",
  mediaBodyRequired: "YouTube found no picture data",
  uploadRateLimitExceeded: "YouTube says too many thumbnails were set recently; set it again later",
  quotaExceeded: "YouTube says the daily quota is used up",
  videoNotFound: "YouTube cannot find the video",
};
export const CHUNK_BYTES = 2 * 1024 * 1024; // a multiple of 256 KiB, as the resumable protocol requires; small so a slow line beats the timeout

/** What YouTube says it holds for a resumable session. */
export type SessionState = { kind: "has"; next: number } | { kind: "done"; youtubeId: string } | { kind: "gone" } | { kind: "unknown" };
const YT_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Asks YouTube how much of a resumable upload it holds (an empty PUT whose content-range is "bytes star slash total"). Costs no quota. Never throws:
 * anything that is not a clear answer is `unknown`. `has.next` is the first byte YouTube still needs (always < total).
 */
export async function askYouTube(http: GoogleHttp, session: string, total: number, signal: AbortSignal): Promise<SessionState> {
  try {
    const res = await http(session, { method: "PUT", signal, headers: { "content-length": "0", "content-range": `bytes */${total}` } });
    if (res.status === 308) {
      const range = res.headers.get("range");
      if (range === null) return { kind: "has", next: 0 };
      const m = /^bytes=0-(\d+)$/.exec(range);
      const last = m ? Number(m[1]) : NaN;
      return Number.isSafeInteger(last) && last + 1 < total ? { kind: "has", next: last + 1 } : { kind: "unknown" };
    }
    if (res.status === 200 || res.status === 201) {
      const id = ((await res.json().catch(() => null)) as { id?: unknown } | null)?.id;
      return typeof id === "string" && YT_ID.test(id) ? { kind: "done", youtubeId: id } : { kind: "unknown" };
    }
    if (res.status === 404 || res.status === 410) return { kind: "gone" };
    return { kind: "unknown" };
  } catch {
    return { kind: "unknown" };
  }
}
export const sessionSecretName = (uploadId: string) => `youtube.upload.${uploadId}.session`;

/** Longer than the OAuth default: one chunk is several MiB. */
export const uploadHttp: GoogleHttp = (url, init) => safeFetch(url, init, { mode: "indirect", timeoutMs: 120_000 });

/** What the uploader needs from the database. src/server/db/youtube-store.ts provides it (youtubeStore); providers never import the database. */
export interface YouTubeStore {
  accessToken(http: GoogleHttp, channelRowId: string): Promise<AccessResult>;
  reserveQuota(call: QuotaCall): Promise<boolean>;
  putSecret(name: string, plain: string, opts: { hint: false }): Promise<void>;
  /** The saved secret, or null when there is none. */
  getSecret(name: string): Promise<string | null>;
  deleteSecret(name: string): Promise<boolean>;
  /** Appends one upload_log row; rejects if the insert fails. */
  logUpload(uploadId: string, event: string): Promise<void>;
}

export interface YouTubeUploaderDeps {
  store: YouTubeStore;
  http?: GoogleHttp;
  chunkBytes?: number;
  /** How often progress is re-reported while a request is in flight, so a long final PUT is never swept as stalled. */
  heartbeatMs?: number;
  /** Test seams: the clock and the wait between tries after a drop. */
  now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** After a drop, keep trying this long since the last good piece, then stop as unclear. */
export const RESUME_BUDGET_MS = 30 * 60_000;
/** Waits between tries after a drop; the last one repeats. */
export const RESUME_BACKOFF_MS = [5_000, 15_000, 30_000, 60_000] as const;
/** Why a continue stops when its saved session cannot be used: it never falls back to a new session. */
const SAVED_UNREADABLE = "the saved YouTube upload could not be read; check YouTube Studio";
/** A sign-in older than this is fetched again before the read-back (Google access tokens last about an hour). */
const TOKEN_FRESH_MS = 50 * 60_000;

function sleepFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("aborted"));
    const onAbort = () => {
      clearTimeout(t);
      reject(new Error("aborted"));
    };
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Thrown for any end we cannot call clear. The message is fixed text: it ends up in the owner's screen and the audit log. */
class Unclear extends Error {
  constructor(msg = "YouTube did not confirm the upload (network or server trouble)") {
    super(msg);
  }
}
class Rejected extends Error {}

const REASONS: Record<string, string> = {
  quotaExceeded: "YouTube says the daily quota is used up",
  uploadLimitExceeded: "YouTube says the channel hit its daily upload limit",
  forbidden: "YouTube refused: this account may not upload to this channel",
  unauthorized: "YouTube refused the sign-in; reconnect the channel",
  invalidMetadata: "YouTube refused the title, description or tags",
  invalidTags: "YouTube refused the tags",
  invalidTitle: "YouTube refused the title",
  invalidDescription: "YouTube refused the description",
  invalidPublishAt: "YouTube refused the publish time",
  mediaBodyRequired: "YouTube found no video data",
  youtubeSignupRequired: "this Google account has no YouTube channel",
};

async function rejectionOf(res: Response): Promise<Rejected> {
  let reason = "";
  try {
    const j = (await res.json()) as { error?: { errors?: Array<{ reason?: unknown }> } };
    const r = j?.error?.errors?.[0]?.reason;
    if (typeof r === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(r)) reason = r;
  } catch {
    // no readable body: the status alone is the reason
  }
  return new Rejected(REASONS[reason] ?? `YouTube refused the upload (HTTP ${res.status}${reason ? `, ${reason}` : ""})`);
}

export function createYouTubeUploader(deps: YouTubeUploaderDeps): Uploader {
  const http = deps.http ?? uploadHttp;
  const chunkBytes = deps.chunkBytes ?? CHUNK_BYTES;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? sleepFor;

  async function send(url: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
    try {
      return await http(url, { ...init, signal });
    } catch (e) {
      if (signal.aborted) throw e;
      throw new Unclear();
    }
  }

  return {
    async setThumbnail(channelRowId, youtubeId, png, signal) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(youtubeId)) return { ok: false, reason: "the video id is not a YouTube id" };
      if (png.length === 0) return { ok: false, reason: "the thumbnail file is empty" };
      if (png.length > THUMBNAIL_MAX_BYTES) return { ok: false, reason: `the thumbnail is over YouTube's 2 MB limit (${(png.length / 1048576).toFixed(1)} MB)` };
      try {
        const tok = await deps.store.accessToken(http, channelRowId);
        if (!tok.ok) return { ok: false, reason: tok.reason === "unavailable" ? "could not get a YouTube sign-in right now" : "the channel needs to be reconnected or confirmed (Settings, Channels)" };
        if (!(await deps.store.reserveQuota("thumbnails.set"))) return { ok: false, reason: `not enough YouTube quota left today (a thumbnail costs ${quotaCost("thumbnails.set")} units)` };
        const res = await http(THUMB_URL + encodeURIComponent(youtubeId), {
          method: "POST", signal, body: new Uint8Array(png), headers: { authorization: `Bearer ${tok.accessToken}`, "content-type": "image/png", "content-length": String(png.length) },
        });
        if (res.ok) return { ok: true };
        let reason = "";
        try {
          const r = ((await res.json()) as { error?: { errors?: Array<{ reason?: unknown }> } })?.error?.errors?.[0]?.reason;
          if (typeof r === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(r)) reason = r;
        } catch {
          // the status alone is the reason
        }
        return { ok: false, reason: THUMB_REASONS[reason] ?? `YouTube refused the thumbnail (HTTP ${res.status}${reason ? `, ${reason}` : ""})` };
      } catch {
        return { ok: false, reason: "YouTube did not answer the thumbnail request (network trouble)" };
      }
    },

    async upload(uploadId, onProgress, signal, target?: UploadTarget): Promise<UploadOutcome> {
      if (!target) return { kind: "failed", reason: "no approved file was handed to the uploader" };
      if (!Number.isSafeInteger(target.bytes) || target.bytes < 1) return { kind: "failed", reason: "the approved video file is empty" };
      // The session address is a bearer-style capability: delete it once the upload ended clearly. An unclear end keeps it for the check.
      const dropSession = async () => void (await deps.store.deleteSecret(sessionSecretName(uploadId)).catch(() => false));
      try {
        // 1. the sign-in (not a YouTube call). A continue needs none to go on (the session address is the capability): it signs in
        //    only for the read-back, so a sign-in problem can never turn an unclear upload into a clear failure.
        const total = target.bytes;
        const continuing = target.mode === "continue";
        let auth: Record<string, string> | null = null;
        let tokenAt = 0;
        const signIn = async (): Promise<UploadOutcome | null> => {
          const tok = await deps.store.accessToken(http, target.channelRowId);
          if (!tok.ok) return { kind: "failed", reason: tok.reason === "unavailable" ? "could not get a YouTube sign-in right now; try again" : "the channel needs to be reconnected or confirmed (Settings, Channels)" };
          auth = { authorization: `Bearer ${tok.accessToken}` };
          tokenAt = now();
          return null;
        };
        if (!continuing) {
          const no = await signIn();
          if (no) return no;
        }
        // 3. Progress. 1 byte of progress makes the job treat any throw as "check Studio first", so it is reported right before
        // the first byte may leave (or the first question about a saved session). `reported` is the highest value the job
        // accepted; the heartbeat repeats exactly that (never a lower, stale number). Reports and heartbeats run one at a time,
        // so a tick can never land after (and be refused as lower than) a newer report.
        let reported = 0;
        let queue: Promise<unknown> = Promise.resolve();
        const report = (n: number, extra?: ProgressNote): Promise<void> => {
          const r = queue.then(async () => {
            await onProgress(n, extra);
            reported = Math.max(reported, n);
          });
          queue = r.catch(() => undefined);
          return r;
        };
        let beat: ReturnType<typeof setInterval> | undefined;
        const goLive = async () => {
          if (beat) return;
          await report(1);
          beat = setInterval(() => { queue = queue.then(() => onProgress(reported)).catch(() => undefined); }, deps.heartbeatMs ?? 60_000);
          beat.unref?.(); // never keep a process alive; cleared in the finally below
        };
        let youtubeId: string | null = null;
        let sess = "";
        try {
          // `sent` = bytes YouTube confirmed. `budgetFrom` = the last good piece: trouble may last RESUME_BUDGET_MS from there.
          let sent = 0;
          let budgetFrom = now();
          let lastPieceSent = false;

          // One PUT of a piece. "drop" = no clear answer (network, timeout, 5xx/408, or YouTube kept less than sent): ask and resume.
          const put = async (data: Buffer, start: number, last: boolean): Promise<string | null | "drop"> => {
            const end = start + data.length - 1;
            let res: Response;
            try {
              res = await http(sess, {
                method: "PUT", signal, body: data as unknown as BodyInit,
                headers: { "content-length": String(data.length), "content-range": `bytes ${start}-${end}/${total}`, "content-type": "video/mp4" },
              });
            } catch (e) {
              if (signal.aborted) throw e;
              return "drop";
            }
            if (last) {
              // The final answer decides whether a video exists, so ONLY a 200/201 with an id is a result. Anything else (4xx
              // included) could be a lost, late or misrouted answer for a video that was created: ask YouTube (askYouTube says
              // "done" with the id, or "has" = no video yet).
              if (res.status === 200 || res.status === 201) {
                const id = ((await res.json().catch(() => null)) as { id?: unknown } | null)?.id;
                if (typeof id === "string" && YT_ID.test(id)) return id;
                throw new Unclear("YouTube accepted the upload but its answer had no video id");
              }
              return "drop";
            }
            if (res.status === 308) {
              const m = /^bytes=0-(\d+)$/.exec(res.headers.get("range") ?? "");
              const kept = m ? Number(m[1]) : -1;
              if (kept === end) return null;
              if (kept > end) throw new Unclear("YouTube said it kept more data than was sent");
              return "drop"; // YouTube kept less than this piece: ask where to go on from
            }
            if (res.status >= 400 && res.status < 500 && res.status !== 408) throw await rejectionOf(res);
            return "drop";
          };

          // 4. Read the approved file from its start (so the hash and length are always checked in full) and send from `from`.
          //    A full buffer is held back until more data (or the verified end) arrives, so the final chunk is always sent after
          //    the stream ended cleanly (hash and length matched).
          type Step = { kind: "uploaded"; id: string } | { kind: "drop" } | { kind: "failed"; outcome: UploadOutcome };
          const sendFrom = async (from: number): Promise<Step> => {
            const src = await target.open();
            let read = 0;
            let at = from;
            let held: Buffer = Buffer.alloc(0);
            try {
              for await (const c of src) {
                const chunk = c as Buffer;
                const skip = Math.min(chunk.length, Math.max(0, from - read));
                read += chunk.length;
                if (skip === chunk.length) continue; // YouTube already has these bytes: read (hashed) but not sent
                held = Buffer.concat([held, chunk.subarray(skip)]);
                while (held.length > chunkBytes) {
                  const r = await put(held.subarray(0, chunkBytes), at, false);
                  if (r === "drop") {
                    src.destroy();
                    return { kind: "drop" };
                  }
                  at += chunkBytes;
                  held = held.subarray(chunkBytes);
                  sent = at;
                  budgetFrom = now();
                  await report(sent);
                }
              }
            } catch (e) {
              if (e instanceof Unclear || e instanceof Rejected || signal.aborted) throw e;
              // the file stream itself failed or its hash/length check failed: the last chunk was never sent, so no video exists
              src.destroy();
              return {
                kind: "failed",
                outcome: e instanceof StoredFileError && e.message === FILE_CHANGED_MESSAGE
                  ? { kind: "failed", reason: "the video file changed after it was approved; nothing was published" }
                  : { kind: "failed", reason: "the video file could not be read to the end; nothing was published" },
              };
            }
            if (at + held.length !== total) return { kind: "failed", outcome: { kind: "failed", reason: "the video file changed after it was approved; nothing was published" } };
            // Point of no return: re-check the approval and switches right before the final chunk. Stopping here is clean (no video yet).
            const stop = await target.preFinal().catch(() => "the check before the last piece could not run");
            if (stop) {
              return { kind: "failed", outcome: { kind: "failed", reason: stop === "approval_changed" ? "the approval changed before the last piece was sent; nothing was published" : stop === "policy" ? "publishing was switched off or not allowed before the last piece was sent; nothing was published" : `stopped before the last piece was sent: ${stop}` } };
            }
            // Liveness right before the final PUT (every send of it): if this attempt was superseded, onProgress throws and we stop.
            await report(Math.max(1, sent));
            lastPieceSent = true; // from here a video may exist even if no answer comes back
            const id = await put(held, at, true);
            return id === null || id === "drop" ? { kind: "drop" } : { kind: "uploaded", id };
          };

          // 5. After a drop: wait (5 s, 15 s, 30 s, then every minute) and ask YouTube how much it holds, until the budget is spent.
          const waitAndAsk = async (): Promise<Exclude<SessionState, { kind: "unknown" }>> => {
            for (let i = 0; ; i++) {
              const left = budgetFrom + RESUME_BUDGET_MS - now();
              if (left <= 0) throw new Unclear("YouTube did not confirm the upload for 30 minutes (network or server trouble)");
              if (i === 0) await report(reported, { waitingUntil: new Date(Date.now() + left) });
              await sleep(Math.min(RESUME_BACKOFF_MS[i] ?? RESUME_BACKOFF_MS.at(-1)!, left), signal);
              const st = await askYouTube(http, sess, total, signal);
              if (signal.aborted) throw new Unclear();
              if (st.kind !== "unknown") return st;
            }
          };

          // 2. open a new resumable session: reserve the quota first (videos.insert). Returns the session or a clear failure.
          const openSession = async (): Promise<string | UploadOutcome> => {
          if (continuing) throw new Unclear(SAVED_UNREADABLE); // a continue never opens a new session
          if (auth === null) {
            const no = await signIn();
            if (no) return no;
          }
          if (!(await deps.store.reserveQuota("videos.insert"))) return { kind: "failed", reason: `not enough YouTube quota left today (this upload costs ${quotaCost("videos.insert")} units)` };

          // 2. open the resumable session
          const d = target.details;
          const status: Record<string, unknown> = { privacyStatus: target.visibility, selfDeclaredMadeForKids: d.madeForKids, containsSyntheticMedia: d.synthetic };
          if (target.visibility === "private" && target.publishAt !== null) status.publishAt = new Date(target.publishAt).toISOString();
          const init = await send(INIT_URL, {
            method: "POST",
            headers: { ...(auth ?? {}), "content-type": "application/json; charset=UTF-8", "x-upload-content-length": String(target.bytes), "x-upload-content-type": "video/mp4" },
            body: JSON.stringify({ snippet: { title: d.title, description: d.description, tags: d.tags, categoryId: String(d.categoryId), defaultLanguage: d.language }, status }),
          }, signal);
          if (init.status >= 400 && init.status < 500) throw await rejectionOf(init);
          const opened = init.headers.get("location");
          if (!init.ok || !opened || !opened.startsWith(SESSION_PREFIX)) return { kind: "failed", reason: "YouTube did not open an upload session; nothing was sent" };
          try {
            await deps.store.putSecret(sessionSecretName(uploadId), opened, { hint: false });
          } catch {
            return { kind: "failed", reason: "could not store the upload session safely; nothing was sent" };
          }

          // The title we sent, so "Check on YouTube" matches what YouTube was given even if the details change later.
          try {
            await deps.store.logUpload(uploadId, `sent_title: ${d.title}`);
          } catch {
            await dropSession();
            return { kind: "failed", reason: "could not record the upload title; nothing was sent" };
          }

          await note(deps.store, uploadId, "session_opened");
          return opened;
          };

          // A saved session (an earlier attempt that ended unclear): ask YouTube before anything else. Only a retry (after "Check on
          // YouTube") may open a new session when the saved one is gone; a continue stays unclear.
          // A continue goes live first: from here every throw is recorded as unclear (bytes went out in an earlier attempt).
          if (continuing) await goLive();
          let saved: string | null;
          try {
            saved = await deps.store.getSecret(sessionSecretName(uploadId));
          } catch {
            if (continuing) throw new Unclear(SAVED_UNREADABLE);
            saved = null;
          }
          if (continuing && (saved === null || !saved.startsWith(SESSION_PREFIX))) throw new Unclear(SAVED_UNREADABLE);
          if (saved !== null && !saved.startsWith(SESSION_PREFIX)) await dropSession();
          else if (saved !== null) {
            await goLive();
            sess = saved;
            budgetFrom = now();
            const first = await askYouTube(http, sess, total, signal);
            const st = first.kind === "unknown" ? await waitAndAsk() : first;
            if (st.kind === "done") youtubeId = st.youtubeId;
            else if (st.kind === "has") {
              sent = st.next;
              await report(Math.max(reported, sent), { sendingFrom: sent });
            } else {
              if (target.mode === "continue") throw new Unclear("YouTube no longer has this upload");
              await dropSession();
              sess = "";
            }
          }
          if (youtubeId === null && sess === "") {
            const opened = await openSession();
            if (typeof opened !== "string") return opened;
            sess = opened;
            await goLive();
            budgetFrom = now();
          }

          while (youtubeId === null) {
            const step = await sendFrom(sent);
            if (step.kind === "uploaded") {
              youtubeId = step.id;
              break;
            }
            if (step.kind === "failed") {
              // Once the last piece went out, Google may still finish that request: never "nothing was published".
              if (lastPieceSent) throw new Unclear("stopped after the last piece had already been sent once; check YouTube Studio");
              await dropSession();
              return step.outcome;
            }
            const st = await waitAndAsk();
            if (st.kind === "done") {
              youtubeId = st.youtubeId;
              break;
            }
            if (st.kind === "gone") throw new Unclear("YouTube no longer has this upload");
            if (st.next < sent) throw new Unclear("YouTube kept less data than was sent");
            if (st.next > sent) budgetFrom = now(); // only real progress restarts the 30 minutes
            sent = st.next;
            await report(Math.max(reported, sent), { sendingFrom: sent });
          }
        } finally {
          if (beat) clearInterval(beat); // a tick must not abort the read-back below
        }
        if (youtubeId === null) throw new Unclear();
        await onProgress(total).catch(() => undefined);

        // 6. read back what YouTube actually kept (an unaudited project may be forced to private). A failed read-back never
        //    undoes the success: the video exists. The sign-in may have expired during a long upload: get a fresh one first.
        const before = auth as Record<string, string> | null; // assigned inside signIn
        if (before === null || now() - tokenAt > TOKEN_FRESH_MS) await signIn().catch(() => null);
        const readAuth = auth as Record<string, string> | null;
        if (readAuth === null) await note(deps.store, uploadId, "readback_failed");
        else await readBack(deps.store, http, readAuth, signal, uploadId, youtubeId, target.visibility);
        await dropSession();
        return { kind: "uploaded", youtubeId };
      } catch (e) {
        if (e instanceof Rejected) {
          await dropSession();
          return { kind: "failed", reason: e.message };
        }
        throw e;
      }
    },
  };
}

async function note(store: YouTubeStore, uploadId: string, event: string): Promise<void> {
  await store.logUpload(uploadId, event).catch(() => undefined);
}

async function readBack(store: YouTubeStore, http: GoogleHttp, auth: Record<string, string>, signal: AbortSignal, uploadId: string, ytId: string, approved: string): Promise<void> {
  try {
    if (!(await store.reserveQuota("videos.list"))) return void (await note(store, uploadId, "readback_skipped: quota"));
    const res = await http(`${API}/youtube/v3/videos?part=status&id=${encodeURIComponent(ytId)}`, { headers: auth, signal });
    const j = res.ok ? ((await res.json()) as { items?: Array<{ status?: { privacyStatus?: unknown } }> }) : null;
    const p = j?.items?.[0]?.status?.privacyStatus;
    if (typeof p !== "string" || !/^[a-z]{1,20}$/.test(p)) return void (await note(store, uploadId, "readback_failed"));
    await note(store, uploadId, p === approved ? `readback_ok: ${p}` : `privacy_mismatch: approved=${approved} reported=${p}`);
  } catch {
    await note(store, uploadId, "readback_failed");
  }
}
