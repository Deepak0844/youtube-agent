// Connecting Instagram accounts through the owner's own Meta app. Login keys are written ONLY to the vault; the table
// holds the vault entry name. Codes and tokens are never logged or audited. Every Meta call goes through the injected
// `http` (default: safeFetch), so tests use fakes. Failures return a short reason word, never Meta's text.
import type pg from "pg";
import { STATE_TTL_MS, randomToken, sha256Hex } from "@/server/core/youtube-oauth";
import { buildFacebookAuthUrl, buildInstagramAuthUrl, igTokenSecretName, metaRedirectUri, parseIgProfile, parsePages, type IgWay } from "@/server/core/instagram-oauth";
import type { Keyring } from "@/server/core/vault-crypto";
import { recordAudit } from "@/server/db/audit";
import { metaAppCreds } from "@/server/db/meta-app";
import { getSecret, putSecret } from "@/server/db/vault";
import { GRAPH_VERSION, type MetaHttp } from "@/server/net/meta-http";

type Ring = Keyring | (() => Keyring);
const keyringOf = (r: Ring) => (typeof r === "function" ? r() : r);
// A Page token made from a long-lived login does not expire; store a far date so the rules never block it on time.
const PAGE_TOKEN_EXPIRES_MS = 10 * 365 * 86_400_000;

export type StartMetaResult = { ok: true; url: string } | { ok: false; reason: "no_app" | "bad_app_url" };
export type CompleteMetaResult = { ok: true; added: string[] } | { ok: false; reason: "state" | "no_app" | "bad_app_url" | "exchange" | "no_account" };
export interface IgAccountView { id: string; username: string; way: IgWay; expiresAt: Date; status: "ok" | "reconnect" | "unconfirmed" }

/** Step 1: a hashed one-time state bound to the session, then the login address for that way. */
export async function startMetaConnect(pool: pg.Pool, ring: Ring, a: { sessionId: string; appUrl: string | undefined; way: IgWay }): Promise<StartMetaResult> {
  const redirect = metaRedirectUri(a.appUrl, a.way);
  if (!redirect.ok) return { ok: false, reason: "bad_app_url" };
  const creds = await metaAppCreds(pool, ring, a.way);
  if (!creds) return { ok: false, reason: "no_app" };
  const state = randomToken();
  await pool.query("delete from oauth_states where expires_at < now()");
  await pool.query("insert into oauth_states (state_hash, session_id, verifier, expires_at) values ($1, $2, $3, now() + $4 * interval '1 millisecond')", [
    sha256Hex(state),
    a.sessionId,
    randomToken(), // unused by Meta (no PKCE); the column needs a value
    STATE_TTL_MS,
  ]);
  const build = a.way === "facebook" ? buildFacebookAuthUrl : buildInstagramAuthUrl;
  return { ok: true, url: build({ appId: creds.appId, redirectUri: redirect.uri, state }) };
}

async function getJson(http: MetaHttp, url: string, init?: RequestInit): Promise<Record<string, unknown> | null> {
  try {
    const res = await http(url, init);
    if (!res.ok) return null;
    const j: unknown = await res.json();
    return j && typeof j === "object" ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
const tokenOf = (j: Record<string, unknown> | null) => (typeof j?.access_token === "string" && j.access_token ? j.access_token : null);
const qs = (o: Record<string, string>) => new URLSearchParams(o).toString();

interface Found { igUserId: string; username: string; pageId: string | null; token: string; expiresAt: Date }

async function facebookAccounts(http: MetaHttp, creds: { appId: string; secret: string }, code: string, redirectUri: string): Promise<Found[] | "exchange"> {
  const G = `https://graph.facebook.com/${GRAPH_VERSION}`;
  const short = tokenOf(await getJson(http, `${G}/oauth/access_token?${qs({ client_id: creds.appId, client_secret: creds.secret, redirect_uri: redirectUri, code })}`));
  if (!short) return "exchange";
  const long = tokenOf(await getJson(http, `${G}/oauth/access_token?${qs({ grant_type: "fb_exchange_token", client_id: creds.appId, client_secret: creds.secret, fb_exchange_token: short })}`));
  if (!long) return "exchange";
  const pages = parsePages(await getJson(http, `${G}/me/accounts?fields=id,access_token,instagram_business_account{id,username}`, { headers: { authorization: `Bearer ${long}` } }));
  const until = new Date(Date.now() + PAGE_TOKEN_EXPIRES_MS);
  return pages.map((p) => ({ igUserId: p.igUserId, username: p.username, pageId: p.pageId, token: p.pageToken, expiresAt: until }));
}

async function instagramAccount(http: MetaHttp, creds: { appId: string; secret: string }, code: string, redirectUri: string): Promise<Found[] | "exchange"> {
  const short = tokenOf(
    await getJson(http, "https://api.instagram.com/oauth/access_token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: qs({ client_id: creds.appId, client_secret: creds.secret, grant_type: "authorization_code", redirect_uri: redirectUri, code }),
    }),
  );
  if (!short) return "exchange";
  const longJ = await getJson(http, `https://graph.instagram.com/access_token?${qs({ grant_type: "ig_exchange_token", client_secret: creds.secret, access_token: short })}`);
  const long = tokenOf(longJ);
  if (!long) return "exchange";
  const secs = typeof longJ?.expires_in === "number" ? longJ.expires_in : 60 * 86_400;
  const me = parseIgProfile(await getJson(http, `https://graph.instagram.com/${GRAPH_VERSION}/me?fields=user_id,username`, { headers: { authorization: `Bearer ${long}` } }));
  return me ? [{ ...me, pageId: null, token: long, expiresAt: new Date(Date.now() + secs * 1000) }] : [];
}

/** Step 2 (redirect handler): state is single use and session bound; then exchange the code and store each account. */
export async function completeMetaConnect(
  pool: pg.Pool,
  ring: Ring,
  http: MetaHttp,
  a: { way: IgWay; sessionId: string; state: string; code: string; appUrl: string | undefined },
): Promise<CompleteMetaResult> {
  const used = await pool.query("delete from oauth_states where state_hash = $1 and session_id = $2 and expires_at > now() returning 1", [sha256Hex(a.state), a.sessionId]);
  if (!used.rowCount) return { ok: false, reason: "state" };
  const redirect = metaRedirectUri(a.appUrl, a.way);
  if (!redirect.ok) return { ok: false, reason: "bad_app_url" };
  const creds = await metaAppCreds(pool, ring, a.way);
  if (!creds) return { ok: false, reason: "no_app" };
  const found = await (a.way === "facebook" ? facebookAccounts : instagramAccount)(http, creds, a.code, redirect.uri);
  if (found === "exchange") return { ok: false, reason: "exchange" };
  if (found.length === 0) return { ok: false, reason: "no_account" };

  const c = await pool.connect();
  try {
    await c.query("begin");
    for (const f of found) {
      const name = igTokenSecretName(f.igUserId);
      await putSecret(c, keyringOf(ring), name, f.token, { hint: false });
      await c.query(
        // A Facebook login brings in every Page-linked account: a new one waits for the owner to confirm it before it can be
        // posted to. An account already confirmed (ok, or needing reconnect) is simply reconnected. Instagram login names one
        // account the owner logged into, so it is ready at once.
        `insert into instagram_accounts (ig_user_id, username, way, page_id, token_secret_name, token_expires_at, status) values ($1,$2,$3,$4,$5,$6,$7)
         on conflict (ig_user_id) do update set username = excluded.username, way = excluded.way, page_id = excluded.page_id,
           token_secret_name = excluded.token_secret_name, token_expires_at = excluded.token_expires_at,
           status = case when instagram_accounts.status in ('ok', 'reconnect') then 'ok' else excluded.status end, updated_at = now()`,
        [f.igUserId, f.username, a.way, f.pageId, name, f.expiresAt, a.way === "facebook" ? "unconfirmed" : "ok"],
      );
      await recordAudit(c, "instagram.connected", { username: f.username, way: a.way });
    }
    await c.query("commit");
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
  return { ok: true, added: found.map((f) => f.username) };
}

export async function listAccounts(pool: Pick<pg.Pool, "query">): Promise<IgAccountView[]> {
  const { rows } = await pool.query<{ id: string; username: string; way: IgWay; token_expires_at: Date; status: "ok" | "reconnect" | "unconfirmed" }>(
    "select id, username, way, token_expires_at, status from instagram_accounts where status <> 'disconnected' order by username",
  );
  return rows.map((r) => ({ id: r.id, username: r.username, way: r.way, expiresAt: r.token_expires_at, status: r.status }));
}

/** The owner confirms an account a Facebook login found: only then can it be posted to. */
export async function confirmAccount(pool: pg.Pool, id: string): Promise<boolean> {
  const r = await pool.query<{ username: string }>("update instagram_accounts set status = 'ok', updated_at = now() where id = $1 and status = 'unconfirmed' returning username", [id]);
  if (r.rows[0]) await recordAudit(pool, "instagram.confirmed", { username: r.rows[0].username });
  return (r.rowCount ?? 0) > 0;
}

/** Removes the login key, marks the account disconnected, and cancels its waiting posts. One transaction. */
export async function disconnectAccount(pool: pg.Pool, id: string): Promise<boolean> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const r = await c.query<{ username: string; token_secret_name: string }>(
      "update instagram_accounts set status = 'disconnected', updated_at = now() where id = $1 and status <> 'disconnected' returning username, token_secret_name",
      [id],
    );
    const row = r.rows[0];
    if (!row) {
      await c.query("rollback");
      return false;
    }
    await c.query("delete from secrets where name = $1", [row.token_secret_name]);
    await c.query("update instagram_posts set state = 'cancelled', reason = 'Account disconnected', updated_at = now() where account_id = $1 and state in ('scheduled','missed','blocked')", [id]);
    await recordAudit(c, "instagram.disconnected", { username: row.username });
    await c.query("commit");
    return true;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** The login key for the worker only. Never for a page or a log. */
export async function accountToken(pool: Pick<pg.Pool, "query">, ring: Ring, accountId: string): Promise<string> {
  const { rows } = await pool.query<{ token_secret_name: string }>("select token_secret_name from instagram_accounts where id = $1 and status <> 'disconnected'", [accountId]);
  if (!rows[0]) throw new Error("Instagram account not connected");
  return getSecret(pool, keyringOf(ring), rows[0].token_secret_name);
}
