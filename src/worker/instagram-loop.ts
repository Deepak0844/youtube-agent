// The worker side of Instagram posting: once a minute, run every post that is due, exactly once.
// Order per post: claim -> file check -> daily limit -> (public link) -> container -> upload -> wait until ready ->
// mark publish_sent_at -> publish -> link. publish_sent_at is written BEFORE the publish call, so after a crash a row with it
// and no media id is never published again: it asks the owner to check Instagram.
import { randomUUID } from "node:crypto";
import path from "node:path";
import type pg from "pg";
import { dueDecision, MISSED_AFTER_MS, READY_WAIT_MAX_MS, refreshDue } from "@/server/core/instagram-rules";
import type { NotifyEventId } from "@/server/core/notify";
import type { Keyring } from "@/server/core/vault-crypto";
import { accountToken } from "@/server/db/instagram-accounts";
import { claimPost, type ShortFile } from "@/server/db/instagram-posts";
import { getSecret, putSecret } from "@/server/db/vault";
import type { MetaHttp } from "@/server/net/meta-http";
import { notifySafe, type NotifySend } from "@/server/db/notify";
import { InstagramApiError, type AcctRef, type InstagramClient } from "@/server/providers/instagram/client";
import type { PublicFiles } from "@/server/providers/instagram/tunnel";
import { startReconcileLoop } from "./reconcile-loop";

export interface PostDeps {
  pool: pg.Pool;
  ring: Keyring | (() => Keyring);
  client: InstagramClient;
  openPublicFile(files: { path: string; contentType: string }[]): Promise<PublicFiles>;
  readShort(videoId: string): Promise<ShortFile>;
  /** Storage root, for a post's cover_path. */
  root: string;
  notify?: NotifySend;
  now(): Date;
  /** Wait between container status checks. Default 10 s. */
  pollMs?: number;
}

/** A `posting` row not touched for this long belongs to a run that stopped (crash, restart). */
const STALE_MS = 2 * 60_000;
/** A running post touches its row this often, so a long upload never looks stopped. */
const BEAT_MS = 30_000;
/** Posts this process is running now. Crash recovery never takes one of these over. */
const running = new Set<string>();

/** Marks the post as running here and keeps its row fresh until `work` ends. */
async function owned(deps: PostDeps, id: string, attemptId: string, work: () => Promise<void>): Promise<void> {
  running.add(id);
  const beat = setInterval(() => void touch(deps, id, attemptId).catch(() => undefined), BEAT_MS);
  beat.unref?.();
  try {
    await work();
  } finally {
    clearInterval(beat);
    running.delete(id);
  }
}

interface PostRow {
  id: string; video_id: string; account_id: string; due_at: Date; state: string; caption: string; file_sha256: string; cover_path: string | null;
  container_id: string | null; publish_sent_at: Date | null; attempt_id: string | null; updated_at: Date;
  username: string; way: "facebook" | "instagram"; ig_user_id: string; acct_status: "ok" | "reconnect"; token_expires_at: Date;
}
const SELECT = `select p.*, a.username, a.way, a.ig_user_id, a.status acct_status, a.token_expires_at
  from instagram_posts p join instagram_accounts a on a.id = p.account_id`;

/** A storage-relative path made absolute, or null when it would leave the storage root. */
function insideRoot(root: string, rel: string): string | null {
  const abs = path.resolve(root, rel);
  return abs.startsWith(path.resolve(root) + path.sep) ? abs : null;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function notify(deps: PostDeps, p: { id: string; video_id: string }, event: NotifyEventId, to: string, detail: string) {
  await notifySafe(deps.pool, deps.notify, { event, videoId: p.video_id, from: "instagram.posting", to, transitionId: `instagram.${p.id}.${to}`, detail });
}

/** Ends a post. Only the attempt that owns the row may write it. */
async function finish(deps: PostDeps, p: PostRow, attemptId: string, state: "posted" | "failed" | "check_instagram", reason: string | null) {
  const r = await deps.pool.query("update instagram_posts set state = $3, reason = $4, updated_at = now() where id = $1 and attempt_id = $2 and state = 'posting'", [p.id, attemptId, state, reason]);
  if (!r.rowCount) return;
  if (state === "posted") await notify(deps, p, "instagram_posted", "instagram.posted", `@${p.username}`);
  else if (state === "failed") await notify(deps, p, "instagram_failed", "instagram.failed", `@${p.username}: ${reason ?? ""}`);
  else await notify(deps, p, "instagram_check", "instagram.check", reason ?? "");
}

const touch = (deps: PostDeps, id: string, attemptId: string, set = "", args: unknown[] = []) =>
  deps.pool.query(`update instagram_posts set updated_at = now()${set} where id = $1 and attempt_id = $2 and state = 'posting'`, [id, attemptId, ...args]);

const SLEPT = "The computer slept while posting. Nothing was posted. Post again.";
/** Meta refusals that mean nothing was published. Any other publish error may have gone out: the owner checks. */
const DEFINITE_REFUSALS = new Set([4, 17, 32, 100, 613, 9007, 2207027]);

async function waitReady(deps: PostDeps, acct: AcctRef, p: PostRow, attemptId: string, containerId: string): Promise<string | null> {
  const until = deps.now().getTime() + READY_WAIT_MAX_MS;
  let last = deps.now().getTime();
  let misses = 0;
  for (;;) {
    // A status check only reads: one dropped connection must not end a post whose video Instagram already has.
    const s = await deps.client.containerStatus(acct, containerId).catch((e: unknown) => {
      if (e instanceof InstagramApiError && (e.isAuth || e.code !== null) || ++misses > 6) throw e;
      return null;
    });
    if (!s) {
      await wait(deps.pollMs ?? 10_000);
      continue;
    }
    misses = 0;
    // A long gap between checks means the computer slept: never publish hours late.
    const t = deps.now().getTime();
    if (t - last > MISSED_AFTER_MS) return SLEPT;
    last = t;
    if (s.status === "FINISHED") return null;
    if (s.status === "ERROR" || s.status === "EXPIRED") return `Instagram could not process the video: ${s.message || s.status}`;
    if (s.status === "PUBLISHED") return "already_published";
    if (deps.now().getTime() > until) return "Instagram took too long to process the video. Nothing was posted.";
    await touch(deps, p.id, attemptId);
    await wait(deps.pollMs ?? 10_000);
  }
}

async function publishAndFinish(deps: PostDeps, acct: AcctRef, p: PostRow, attemptId: string, containerId: string, note: string | null, waited?: string | null) {
  // `waited`: the caller already waited for this container. Waiting again would restart the sleep check.
  const ready = waited !== undefined ? waited : await waitReady(deps, acct, p, attemptId, containerId);
  if (ready === "already_published") return finish(deps, p, attemptId, "check_instagram", `Could not confirm the post. Check @${p.username} on Instagram before posting again.`);
  if (ready) return finish(deps, p, attemptId, "failed", ready);
  const marked = await touch(deps, p.id, attemptId, ", publish_sent_at = now()");
  if (!marked.rowCount) return; // no longer ours
  let mediaId: string | undefined;
  for (let tries = 1; mediaId === undefined; tries++) {
    try {
      mediaId = (await deps.client.publish(acct, containerId)).mediaId;
    } catch (e) {
      // Only a definite refusal counts as failed. Otherwise ask Instagram: a container is published at most once, so while it
      // still says FINISHED nothing went out and publishing it again cannot make a second post.
      const why = e instanceof Error ? e.message.slice(0, 200) : "unknown error";
      if (e instanceof InstagramApiError && e.code !== null && DEFINITE_REFUSALS.has(e.code)) return finish(deps, p, attemptId, "failed", e.message);
      await wait(deps.pollMs ?? 10_000);
      const s = await deps.client.containerStatus(acct, containerId).catch(() => null);
      if (tries >= 3 || s?.status !== "FINISHED")
        return finish(deps, p, attemptId, "check_instagram", `Could not confirm the post (${why}). Check @${p.username} on Instagram before posting again.`);
    }
  }
  // Published. From here nothing may end as "failed": that would invite a second public post.
  try {
    await touch(deps, p.id, attemptId, ", media_id = $3", [mediaId]);
    // Right after publishing Instagram often has no link yet (or the call drops): ask a few times before giving up.
    let link = "";
    for (let i = 0; i < 5 && !link; i++) {
      if (i > 0) await wait(deps.pollMs ?? 10_000);
      link = await deps.client.permalink(acct, mediaId).catch(() => "");
    }
    await touch(deps, p.id, attemptId, ", permalink = $3", [link || null]);
    await deps.pool.query(
      "update instagram_posts set state = 'cancelled', reason = 'Already posted to Instagram', updated_at = now() where video_id = $1 and account_id = $2 and id <> $3 and state in ('missed','blocked')",
      [p.video_id, p.account_id, p.id],
    );
    return await finish(deps, p, attemptId, "posted", note);
  } catch {
    return finish(deps, p, attemptId, "check_instagram", `Posted, but the app could not save it. Check @${p.username} on Instagram.`).catch(() => undefined);
  }
}

async function runOne(deps: PostDeps, p: PostRow, attemptId: string): Promise<void> {
  const acct: AcctRef = { igUserId: p.ig_user_id, way: p.way, token: "" };
  let link: PublicFiles | null = null;
  try {
    acct.token = await accountToken(deps.pool, deps.ring, p.account_id);
    const file = await deps.readShort(p.video_id);
    if (file.sha256 !== p.file_sha256) return await finish(deps, p, attemptId, "failed", "The video changed after it was queued. Queue it again.");
    if ((await deps.client.publishLimitLeft(acct)) < 1) return await finish(deps, p, attemptId, "failed", "Instagram's daily post limit is reached. Try again tomorrow.");

    const coverAbs = p.cover_path ? insideRoot(deps.root, p.cover_path) : null;
    // The video always goes by public link: Instagram cuts a direct upload off after about 35 s, which a 70 MB file over a home connection misses.
    const files = [{ path: file.path, contentType: "video/mp4" }, ...(coverAbs ? [{ path: coverAbs, contentType: "image/jpeg" }] : [])];
    let note: string | null = null;
    if (files.length > 0) {
      try {
        link = await deps.openPublicFile(files);
      } catch (e) {
        if (p.way === "instagram") return await finish(deps, p, attemptId, "failed", e instanceof Error ? e.message : "Could not open the public link for Instagram");
        note = "Posted without the custom cover";
      }
    }
    const videoUrl = link ? link.urls[0]! : null;
    const coverUrl = coverAbs && link ? link.urls[1] : undefined;
    const reel = { caption: p.caption, ...(coverUrl ? { coverUrl } : { thumbOffsetMs: 0 }) };
    const make = (r: typeof reel) => deps.client.createContainer(acct, videoUrl ? { ...r, videoUrl } : { ...r, upload: "resumable" });
    // Instagram's download of a 70 MB video from this computer sometimes fails ("Media upload has failed"): a fresh container is the fix it advises.
    let cover = coverUrl;
    for (let attempt = 1; ; attempt++) {
      let c: Awaited<ReturnType<typeof make>>;
      try {
        c = await make(cover ? reel : { caption: p.caption, thumbOffsetMs: 0 });
      } catch (e) {
        // Instagram could not download the cover from the temporary link: post with its own frame instead of failing.
        // A dropped connection while creating: a stray unpublished container is harmless, so make a fresh one.
        if (e instanceof InstagramApiError && e.isNetwork && attempt < 3) {
          await wait(deps.pollMs ?? 10_000);
          continue;
        }
        if (!(cover && e instanceof InstagramApiError && e.isMediaFetch)) throw e;
        cover = undefined;
        note = "Posted without the custom cover (Instagram could not download it)";
        continue;
      }
      await touch(deps, p.id, attemptId, ", container_id = $3", [c.containerId]);
      if (!videoUrl) {
        if (!c.uploadUri) return await finish(deps, p, attemptId, "failed", "Instagram did not give an upload address. Nothing was posted.");
        await deps.client.uploadFile(acct, c.uploadUri, await file.open(), file.bytes, AbortSignal.timeout(READY_WAIT_MAX_MS * 3));
      }
      const ready = await waitReady(deps, acct, p, attemptId, c.containerId);
      if (videoUrl && attempt < 3 && ready?.includes("Media upload has failed")) continue;
      return await publishAndFinish(deps, acct, p, attemptId, c.containerId, note, ready);
    }
  } catch (e) {
    await failFromError(deps, p, attemptId, e);
  } finally {
    await link?.close().catch(() => undefined);
  }
}

async function failFromError(deps: PostDeps, p: PostRow, attemptId: string, e: unknown) {
  if (e instanceof InstagramApiError && e.isAuth) {
    await deps.pool.query("update instagram_accounts set status = 'reconnect', updated_at = now() where id = $1 and status = 'ok'", [p.account_id]);
    await notify(deps, p, "instagram_reconnect", "instagram.reconnect", `@${p.username}`);
    return finish(deps, p, attemptId, "failed", `Reconnect @${p.username} in Settings`);
  }
  const msg = e instanceof Error ? e.message.slice(0, 300) : "Something went wrong. Nothing was posted.";
  return finish(deps, p, attemptId, "failed", msg);
}

/** A `posting` row left by a run that stopped. Resume only what is safe; never publish twice; never post late. */
async function recoverStale(deps: PostDeps, p: PostRow): Promise<void> {
  const attemptId = randomUUID();
  const took = await deps.pool.query(
    "update instagram_posts set attempt_id = $3, updated_at = now() where id = $1 and state = 'posting' and attempt_id is not distinct from $2 and updated_at < $4",
    [p.id, p.attempt_id, attemptId, new Date(deps.now().getTime() - STALE_MS)],
  );
  if (!took.rowCount) return;
  if (p.publish_sent_at) return finish(deps, p, attemptId, "check_instagram", `Could not confirm the post. Check @${p.username} on Instagram before posting again.`);
  const lateBy = deps.now().getTime() - p.updated_at.getTime();
  if (!p.container_id || lateBy > MISSED_AFTER_MS) return finish(deps, p, attemptId, "failed", "The app stopped while posting. Nothing was posted. Post again.");
  const acct: AcctRef = { igUserId: p.ig_user_id, way: p.way, token: "" };
  const containerId = p.container_id;
  await owned(deps, p.id, attemptId, async () => {
    try {
      acct.token = await accountToken(deps.pool, deps.ring, p.account_id);
      await publishAndFinish(deps, acct, p, attemptId, containerId, null);
    } catch (e) {
      await failFromError(deps, p, attemptId, e);
    }
  });
}

/**
 * Runs every due post once. With `detach`, each post runs on its own and this returns after claiming them, so the minute
 * loop keeps ticking while a slow upload goes on (a Post now clicked meanwhile is not held up, so it is never "missed").
 */
export async function runDuePosts(deps: PostDeps, opts: { detach?: (post: Promise<void>) => void } = {}): Promise<void> {
  const now = deps.now();
  const start = (work: Promise<void>) => (opts.detach ? opts.detach(work.catch(() => undefined)) : work);
  const stale = await deps.pool.query<PostRow>(`${SELECT} where p.state = 'posting' and p.updated_at < $1`, [new Date(now.getTime() - STALE_MS)]);
  for (const p of stale.rows) if (!running.has(p.id)) await start(recoverStale(deps, p));
  const due = await deps.pool.query<PostRow>(`${SELECT} where p.state = 'scheduled' and p.due_at <= $1 order by p.due_at`, [now]);
  for (const p of due.rows) {
    const d = dueDecision({ state: p.state, due_at: p.due_at }, { status: p.acct_status, token_expires_at: p.token_expires_at, username: p.username }, now);
    if (!d.run) continue; // missed and blocked are marked by markMissedAndBlocked
    const claim = await claimPost(deps.pool, p.id);
    if (!claim) continue;
    await start(owned(deps, p.id, claim.attemptId, () => runOne(deps, { ...p, attempt_id: claim.attemptId, caption: claim.caption }, claim.attemptId)));
  }
}

/** Due posts that will not run: missed (the app was off) or blocked (login needs reconnecting). One notice each, never a post. */
export async function markMissedAndBlocked(pool: pg.Pool, now: Date, send?: NotifySend): Promise<void> {
  const due = await pool.query<PostRow>(`${SELECT} where p.state = 'scheduled' and p.due_at <= $1`, [now]);
  for (const p of due.rows) {
    const d = dueDecision({ state: p.state, due_at: p.due_at }, { status: p.acct_status, token_expires_at: p.token_expires_at, username: p.username }, now);
    if (d.run || d.becomes === null) continue;
    const r = await pool.query("update instagram_posts set state = $2, reason = $3, updated_at = now() where id = $1 and state = 'scheduled'", [p.id, d.becomes, d.reason]);
    if (!r.rowCount || d.becomes !== "missed") continue;
    const at = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(p.due_at);
    await notifySafe(pool, send, { event: "instagram_missed", videoId: p.video_id, from: "scheduled", to: "instagram.missed", transitionId: `instagram.${p.id}.instagram.missed`, detail: `@${p.username} at ${at} IST. Post now or pick a new time.` });
  }
}

/** Renews Instagram-login keys that have under 10 days left (Meta needs them at least 24 h old). Facebook Page keys do not expire. */
export async function refreshLogins(pool: pg.Pool, ring: Keyring | (() => Keyring), http: MetaHttp, now: Date, send?: NotifySend): Promise<void> {
  const ringNow = typeof ring === "function" ? ring() : ring;
  const { rows } = await pool.query<{ id: string; username: string; token_secret_name: string; token_expires_at: Date; updated_at: Date }>(
    "select id, username, token_secret_name, token_expires_at, updated_at from instagram_accounts where way = 'instagram' and status = 'ok'",
  );
  for (const a of rows) {
    if (!refreshDue(a, now) || now.getTime() - a.updated_at.getTime() < 24 * 3600_000) continue;
    let fresh: { token: string; secs: number } | null = null;
    let refused = false; // Meta said the login is no longer valid (not a blip or an outage)
    try {
      const old = await getSecret(pool, ringNow, a.token_secret_name);
      const res = await http(`https://graph.instagram.com/refresh_access_token?${new URLSearchParams({ grant_type: "ig_refresh_token", access_token: old })}`);
      const j = (await res.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown; error?: { code?: unknown } } | null;
      if (res.ok && typeof j?.access_token === "string" && j.access_token) fresh = { token: j.access_token, secs: typeof j.expires_in === "number" ? j.expires_in : 60 * 86_400 };
      refused = j?.error?.code === 190 || j?.error?.code === 102;
    } catch {
      fresh = null;
    }
    if (fresh) {
      // One account's save failing must not skip the rest until the next hour.
      try {
        await putSecret(pool, ringNow, a.token_secret_name, fresh.token, { hint: false });
        await pool.query("update instagram_accounts set token_expires_at = $2, updated_at = now() where id = $1", [a.id, new Date(now.getTime() + fresh.secs * 1000)]);
      } catch { /* tried again at the next hourly refresh */ }
      continue;
    }
    // A blip or an outage: try again next hour, while the login still works.
    if (!refused && a.token_expires_at.getTime() > now.getTime()) continue;
    const r = await pool.query("update instagram_accounts set status = 'reconnect', updated_at = now() where id = $1 and status = 'ok'", [a.id]);
    if (r.rowCount) await notifySafe(pool, send, { event: "instagram_reconnect", from: "ok", to: "instagram.reconnect", transitionId: `instagram.account.${a.id}.reconnect`, detail: `@${a.username}` });
  }
}

/** The minute loop, single flight. A dry run uses the fake Instagram and never reaches Meta. */
export function startInstagramLoop(o: {
  pool: pg.Pool;
  ring: () => Keyring;
  root: string;
  notify: NotifySend;
  log(message: string): void;
  client: InstagramClient;
  openPublicFile: PostDeps["openPublicFile"];
  readShort: PostDeps["readShort"];
  http: MetaHttp;
}): { stop(): Promise<void> } {
  let lastRefresh = 0; // login renewal at most once an hour
  return startReconcileLoop({
    intervalMs: 60_000,
    log: (m) => o.log(`instagram: ${m}`),
    run: async () => {
      const now = new Date();
      await markMissedAndBlocked(o.pool, now, o.notify);
      if (now.getTime() - lastRefresh >= 3600_000) {
        lastRefresh = now.getTime();
        await refreshLogins(o.pool, o.ring, o.http, now, o.notify);
      }
      await runDuePosts(
        { pool: o.pool, ring: o.ring, client: o.client, openPublicFile: o.openPublicFile, readShort: o.readShort, root: o.root, notify: o.notify, now: () => new Date() },
        { detach: (post) => void post },
      );
    },
  });
}
