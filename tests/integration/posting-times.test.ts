import { randomBytes } from "node:crypto";
import { makeKeyring } from "@/server/core/vault-crypto";
import { GOOGLE_SCOPES } from "@/server/core/youtube-oauth";
import { saveOwnGoogleApp } from "@/server/db/google-app";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadPostingTimes, refreshPostingTimes } from "@/server/db/posting-times";
import { searchesToday } from "@/server/db/research";
import { setSetting } from "@/server/db/settings";
import { completeConnect, confirmChannel, listAccounts, startConnect, type GoogleHttp } from "@/server/db/youtube-channels";
import { withTestDb, type TestDb } from "../support/db";

// Posting times with a fake Google only.

let db: TestDb;
const ring = makeKeyring(randomBytes(32).toString("base64"));
const SESSION = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-08T06:00:00Z");
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const IDS = ["v1", "v2", "v3", "v4", "v5"];

/** Five Shorts posted 18:30 IST, 2 views per subscriber. A search for "broken" fails. */
const http: GoogleHttp = async (url) => {
  const u = new URL(url);
  if (url.includes("oauth2.googleapis.com/token")) return reply({ access_token: "at", refresh_token: "1//r", scope: GOOGLE_SCOPES.join(" ") });
  if (url.includes("userinfo")) return reply({ sub: "sub-1", email: "me@example.com" });
  if (u.pathname.endsWith("/channels")) {
    if (u.searchParams.get("mine")) return reply({ items: [{ id: "UCchan1", snippet: { title: "Mine" } }] });
    return reply({ items: [{ id: "UCother1", snippet: { title: "Other" }, statistics: { subscriberCount: "1000" } }] });
  }
  if (u.pathname.endsWith("/playlistItems")) {
    const ids = u.searchParams.get("playlistId") === "UUother1" ? IDS : ["mine1"];
    return reply({ items: ids.map((videoId) => ({ contentDetails: { videoId } })) });
  }
  if (u.pathname.endsWith("/search")) return u.searchParams.get("q") === "broken" ? reply({}, 500) : reply({ items: IDS.map((videoId) => ({ id: { videoId } })) });
  if (u.pathname.endsWith("/videos")) {
    const asked = u.searchParams.get("id")!.split(",");
    if (asked[0] === "mine1") return reply({ items: [{ id: "mine1", snippet: { channelId: "UCchan1", title: "Inside elevators", publishedAt: "2026-11-20T13:00:00Z" }, statistics: { viewCount: "1" }, contentDetails: { duration: "PT40S" } }] });
    return reply({ items: IDS.map((id) => ({ id, snippet: { channelId: "UCother1", title: id, publishedAt: "2026-11-20T13:00:00Z" }, statistics: { viewCount: "2000" }, contentDetails: { duration: "PT40S" } })) });
  }
  return reply({}, 500);
};

async function connect(): Promise<void> {
  const r = await startConnect(db.pool, { sessionId: SESSION, appUrl: "http://localhost:3000" });
  if (!r.ok) throw new Error(r.reason);
  await completeConnect(db.pool, ring, http, { sessionId: SESSION, state: new URL(r.url).searchParams.get("state")!, code: "c", appUrl: "http://localhost:3000" });
  await confirmChannel(db.pool, (await listAccounts(db.pool))[0]!.channels[0]!.id, SESSION);
}
const words = (w: string[]) => setSetting(db.pool, "posting.search_words", w, { actor: "session" });
const refresh = () => refreshPostingTimes(db.pool, ring, http, NOW);

beforeAll(async () => { db = await withTestDb(); });
afterAll(async () => { await db?.stop(); });
beforeEach(async () => {
  await db.reset();
  await saveOwnGoogleApp(db.pool, ring, { clientId: "123456789012-abcdefghijklmnopqrstuv12.apps.googleusercontent.com", clientSecret: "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1" });
  await connect();
});

describe("posting times", () => {
  it("saves block totals and nothing else", async () => {
    await words(["how things work"]);
    expect((await refresh()).ok).toBe(true);
    const t = (await loadPostingTimes(db.pool))!;
    expect(t).toEqual({ refreshedAt: NOW.toISOString(), checked: 5, blocks: [], words: ["how things work"] }); // one channel counts 3 times at most
  });
  it("a failed second search keeps the old times", async () => {
    await words(["how things work"]);
    await refresh();
    const before = await loadPostingTimes(db.pool);
    await words(["how things work", "broken"]);
    expect((await refreshPostingTimes(db.pool, ring, http, new Date("2026-12-09T06:00:00Z"))).ok).toBe(false);
    expect(await loadPostingTimes(db.pool)).toEqual(before);
  });
  it("counts every search in the daily cap", async () => {
    await words(["how things work", "inside machines"]);
    await refresh();
    expect(await searchesToday(db.pool, NOW)).toBe(2);
  });
  it("makes its own words from your channel and the watched ones", async () => {
    await db.ownerPool.query("insert into research_watch (owner_channel_id, competitor_id, title) values ('UCchan1', 'UCother1', 'Other')");
    const r = await refresh();
    expect(r.ok && r.times.words.join(" ")).toContain("elevators");
    expect(r.ok && r.times.checked).toBe(5);
    expect(await searchesToday(db.pool, NOW)).toBeGreaterThan(0);
  });
});
