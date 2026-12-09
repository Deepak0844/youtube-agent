import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateMasterKey, makeKeyring } from "@/server/core/vault-crypto";
import { accountToken, completeMetaConnect, confirmAccount, disconnectAccount, listAccounts, startMetaConnect } from "@/server/db/instagram-accounts";
import { saveMetaApp } from "@/server/db/meta-app";
import type { MetaHttp } from "@/server/net/meta-http";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
const ring = makeKeyring(generateMasterKey());
const APP = "http://localhost:3000";
const session = randomUUID();
beforeAll(async () => {
  db = await withTestDb();
});
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
  await saveMetaApp(db.pool, ring, { appId: "1234567890", secret: "0123456789abcdef0123456789abcdef", igAppId: "9876543210", igSecret: "fedcba9876543210fedcba9876543210" });
});

const PAGES = { data: [{ id: "P1", access_token: "PAGE-TOKEN-1", instagram_business_account: { id: "17841", username: "abc" } }, { id: "P2", access_token: "PT2" }] };
function fakeMeta(over: { pages?: unknown; fail?: string } = {}) {
  const seen: string[] = [];
  const http: MetaHttp = async (url) => {
    seen.push(url);
    const u = new URL(url);
    const reply = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status });
    if (over.fail && url.includes(over.fail)) return reply({ error: { message: "nope", code: 100 } }, 400);
    if (u.host === "graph.facebook.com" && u.pathname.endsWith("/oauth/access_token")) {
      return reply(u.searchParams.get("grant_type") === "fb_exchange_token" ? { access_token: "FB-LONG", expires_in: 5184000 } : { access_token: "FB-SHORT" });
    }
    if (u.host === "graph.facebook.com" && u.pathname.endsWith("/me/accounts")) return reply(over.pages ?? PAGES);
    if (u.host === "api.instagram.com") return reply({ access_token: "IG-SHORT", user_id: 17842 });
    if (u.host === "graph.instagram.com" && u.pathname === "/access_token") return reply({ access_token: "IG-LONG", expires_in: 5184000 });
    if (u.host === "graph.instagram.com" && u.pathname.endsWith("/me")) return reply({ user_id: "17842", username: "xyz" });
    return reply({ error: { message: "unexpected" } }, 404);
  };
  return { http, seen };
}
async function connect(way: "facebook" | "instagram", http: MetaHttp) {
  const s = await startMetaConnect(db.pool, ring, { sessionId: session, appUrl: APP, way });
  if (!s.ok) throw new Error(s.reason);
  const state = new URL(s.url).searchParams.get("state")!;
  return completeMetaConnect(db.pool, ring, http, { way, sessionId: session, state, code: "CODE", appUrl: APP });
}

describe("connecting Instagram accounts", () => {
  it("Facebook login stores one account per linked Page, with the Page token in the vault", async () => {
    expect(await connect("facebook", fakeMeta().http)).toEqual({ ok: true, added: ["abc"] });
    const [a] = await listAccounts(db.pool);
    expect(a).toMatchObject({ username: "abc", way: "facebook", status: "unconfirmed" });
    expect(await accountToken(db.pool, ring, a!.id)).toBe("PAGE-TOKEN-1");
    const row = JSON.stringify((await db.ownerPool.query("select * from instagram_accounts")).rows);
    expect(row).not.toContain("PAGE-TOKEN-1");
  });
  it("Instagram login stores the long-lived token with its 60-day expiry", async () => {
    expect(await connect("instagram", fakeMeta().http)).toEqual({ ok: true, added: ["xyz"] });
    const [a] = await listAccounts(db.pool);
    expect(a).toMatchObject({ username: "xyz", way: "instagram" });
    expect(Math.round((a!.expiresAt.getTime() - Date.now()) / 86_400_000)).toBe(60);
    expect(await accountToken(db.pool, ring, a!.id)).toBe("IG-LONG");
  });
  it("a Facebook-found account is posted to only after the owner confirms it, and a reconnect keeps it confirmed", async () => {
    await connect("facebook", fakeMeta().http);
    const [a] = await listAccounts(db.pool);
    expect(await confirmAccount(db.pool, a!.id)).toBe(true);
    expect(await confirmAccount(db.pool, a!.id)).toBe(false);
    await connect("facebook", fakeMeta().http);
    expect((await listAccounts(db.pool))[0]).toMatchObject({ status: "ok" });
  });
  it("connecting the same account again updates it without a duplicate", async () => {
    await connect("facebook", fakeMeta().http);
    await connect("facebook", fakeMeta().http);
    expect(await listAccounts(db.pool)).toHaveLength(1);
  });
  it("a state works once, and only for the same session", async () => {
    const s = await startMetaConnect(db.pool, ring, { sessionId: session, appUrl: APP, way: "facebook" });
    if (!s.ok) throw new Error();
    const state = new URL(s.url).searchParams.get("state")!;
    expect(await completeMetaConnect(db.pool, ring, fakeMeta().http, { way: "facebook", sessionId: randomUUID(), state, code: "C", appUrl: APP })).toEqual({ ok: false, reason: "state" });
    expect(await completeMetaConnect(db.pool, ring, fakeMeta().http, { way: "facebook", sessionId: session, state, code: "C", appUrl: APP })).toEqual({ ok: true, added: ["abc"] });
    expect(await completeMetaConnect(db.pool, ring, fakeMeta().http, { way: "facebook", sessionId: session, state, code: "C", appUrl: APP })).toEqual({ ok: false, reason: "state" });
  });
  it("no linked Instagram account is a plain refusal", async () => {
    expect(await connect("facebook", fakeMeta({ pages: { data: [] } }).http)).toEqual({ ok: false, reason: "no_account" });
  });
  it("a refused code exchange is a plain refusal", async () => {
    expect(await connect("instagram", fakeMeta({ fail: "api.instagram.com" }).http)).toEqual({ ok: false, reason: "exchange" });
  });
  it("no Instagram app saved means the instagram way cannot start", async () => {
    await db.reset();
    await saveMetaApp(db.pool, ring, { appId: "1234567890", secret: "0123456789abcdef0123456789abcdef" });
    expect(await startMetaConnect(db.pool, ring, { sessionId: session, appUrl: APP, way: "instagram" })).toEqual({ ok: false, reason: "no_app" });
  });
  it("disconnecting removes the key and cancels waiting posts; audit rows hold no token", async () => {
    await connect("facebook", fakeMeta().http);
    const [a] = await listAccounts(db.pool);
    const v = (await db.pool.query("insert into videos (format, kind, language, topic) values ('short','mango','en','t') returning id")).rows[0].id;
    await db.pool.query("insert into instagram_posts (video_id, account_id, due_at, kind, state, file_sha256, caption) values ($1,$2,now() + interval '1 day','scheduled','scheduled','s','c')", [v, a!.id]);
    await disconnectAccount(db.pool, a!.id);
    expect(await listAccounts(db.pool)).toHaveLength(0);
    expect((await db.ownerPool.query("select count(*)::int n from secrets where name like 'instagram.%'")).rows[0].n).toBe(0);
    const post = (await db.pool.query("select state, reason from instagram_posts")).rows[0];
    expect(post).toEqual({ state: "cancelled", reason: "Account disconnected" });
    const audit = JSON.stringify((await db.ownerPool.query("select * from audit_log")).rows);
    expect(audit).not.toContain("PAGE-TOKEN-1");
    expect(audit).not.toContain("FB-LONG");
  });
});
