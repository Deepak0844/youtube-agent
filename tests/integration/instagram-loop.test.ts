import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { igTokenSecretName } from "@/server/core/instagram-oauth";
import { generateMasterKey, makeKeyring } from "@/server/core/vault-crypto";
import { reschedulePost } from "@/server/db/instagram-posts";
import { getSecret, putSecret } from "@/server/db/vault";
import type { MetaHttp } from "@/server/net/meta-http";
import { markMissedAndBlocked, refreshLogins } from "@/worker/instagram-loop";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
const ring = makeKeyring(generateMasterKey());
const now = new Date("2026-12-05T10:00:00Z");
beforeAll(async () => {
  db = await withTestDb();
});
afterAll(async () => {
  await db?.stop();
});
let notes: string[] = [];
const notify = async (e: { event: string; transitionId: string }) => void notes.push(`${e.event}|${e.transitionId}`);
beforeEach(async () => {
  await db.reset();
  notes = [];
});

async function account(way: "facebook" | "instagram", daysLeft: number, status = "ok") {
  const ig = `ig-${way}`;
  await putSecret(db.pool, ring, igTokenSecretName(ig), "OLD-TOKEN");
  return (
    await db.pool.query(
      "insert into instagram_accounts (ig_user_id, username, way, token_secret_name, token_expires_at, status, updated_at) values ($1,'abc',$2,$3,$4,$5, $6::timestamptz - interval '2 days') returning id",
      [ig, way, igTokenSecretName(ig), new Date(now.getTime() + daysLeft * 86_400_000), status, now],
    )
  ).rows[0].id as string;
}
async function post(accountId: string, minutesAgo: number) {
  const v = (await db.pool.query("insert into videos (format, kind, language, topic) values ('short','mango','en','t') returning id")).rows[0].id;
  return (
    await db.pool.query(
      "insert into instagram_posts (video_id, account_id, due_at, kind, state, file_sha256, caption) values ($1,$2,$3,'scheduled','scheduled','s','c') returning id",
      [v, accountId, new Date(now.getTime() - minutesAgo * 60_000)],
    )
  ).rows[0].id as string;
}
const state = async (id: string) => (await db.pool.query("select state, reason from instagram_posts where id = $1", [id])).rows[0];

describe("missed and blocked posts", () => {
  it("a post due 30 minutes ago (app was off) becomes missed, with one notice, and is never posted", async () => {
    const id = await post(await account("facebook", 3650), 30);
    await markMissedAndBlocked(db.pool, now, notify);
    await markMissedAndBlocked(db.pool, now, notify);
    expect((await state(id)).state).toBe("missed");
    expect(notes).toEqual([`instagram_missed|instagram.${id}.instagram.missed`]);
  });
  it("a post due now on an account that needs reconnecting becomes blocked", async () => {
    const id = await post(await account("facebook", 3650, "reconnect"), 0);
    await markMissedAndBlocked(db.pool, now, notify);
    expect(await state(id)).toEqual({ state: "blocked", reason: "Reconnect @abc in Settings" });
  });
  it("a post due soon is left alone", async () => {
    const id = await post(await account("facebook", 3650), -5);
    await markMissedAndBlocked(db.pool, now, notify);
    expect((await state(id)).state).toBe("scheduled");
  });
  it("rescheduling a missed post makes it scheduled again", async () => {
    const id = await post(await account("facebook", 3650), 30);
    await markMissedAndBlocked(db.pool, now, notify);
    expect(await reschedulePost(db.pool, id, new Date(now.getTime() + 3600_000))).toBe(true);
    expect(await state(id)).toEqual({ state: "scheduled", reason: null });
  });
});

describe("login renewal", () => {
  const http = (reply: unknown, status = 200): { http: MetaHttp; urls: string[] } => {
    const urls: string[] = [];
    return { urls, http: async (url) => (urls.push(url), new Response(JSON.stringify(reply), { status })) };
  };
  it("an Instagram login with 9 days left is renewed: new key, later expiry", async () => {
    const id = await account("instagram", 9);
    const h = http({ access_token: "NEW-TOKEN", expires_in: 5184000 });
    await refreshLogins(db.pool, ring, h.http, now, notify);
    expect(h.urls[0]).toMatch(/^https:\/\/graph\.instagram\.com\/refresh_access_token\?grant_type=ig_refresh_token&access_token=/);
    expect(await getSecret(db.pool, ring, igTokenSecretName("ig-instagram"))).toBe("NEW-TOKEN");
    const exp = (await db.pool.query("select token_expires_at from instagram_accounts where id = $1", [id])).rows[0].token_expires_at as Date;
    expect(Math.round((exp.getTime() - now.getTime()) / 86_400_000)).toBe(60);
  });
  it("11 days left, or a Facebook Page login, is not touched", async () => {
    await account("instagram", 11);
    const h = http({});
    await refreshLogins(db.pool, ring, h.http, now, notify);
    expect(h.urls).toEqual([]);
    await db.reset();
    await account("facebook", 5);
    await refreshLogins(db.pool, ring, h.http, now, notify);
    expect(h.urls).toEqual([]);
  });
  it("a network blip or Meta outage does not force a reconnect", async () => {
    const id = await account("instagram", 9);
    await refreshLogins(db.pool, ring, http({ error: { message: "down", code: 2 } }, 503).http, now, notify);
    await refreshLogins(db.pool, ring, async () => { throw new Error("offline"); }, now, notify);
    expect((await db.pool.query("select status from instagram_accounts where id = $1", [id])).rows[0].status).toBe("ok");
    expect(notes).toEqual([]);
  });
  it("a failed renewal asks to reconnect, once", async () => {
    const id = await account("instagram", 9);
    await refreshLogins(db.pool, ring, http({ error: { message: "bad", code: 190 } }, 400).http, now, notify);
    await refreshLogins(db.pool, ring, http({ error: { message: "bad", code: 190 } }, 400).http, now, notify);
    expect((await db.pool.query("select status from instagram_accounts where id = $1", [id])).rows[0].status).toBe("reconnect");
    expect(notes).toEqual([`instagram_reconnect|instagram.account.${id}.reconnect`]);
    expect(await getSecret(db.pool, ring, igTokenSecretName("ig-instagram"))).toBe("OLD-TOKEN");
  });
});
