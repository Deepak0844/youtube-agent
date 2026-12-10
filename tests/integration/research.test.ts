import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SEARCH_DAILY_MAX } from "@/server/core/research";
import { makeKeyring } from "@/server/core/vault-crypto";
import { GOOGLE_SCOPES } from "@/server/core/youtube-oauth";
import { saveOwnGoogleApp } from "@/server/db/google-app";
import {
  addByHandle, decideCandidate, discoverCompetitors, findWinners, loadResearch, purgeStaleResearch, refreshTrends, refreshWatched, removeWatched, reserveSearch, runCompetitorsJob, searchesToday,
} from "@/server/db/research";
import { completeConnect, confirmChannel, listAccounts, startConnect, type GoogleHttp } from "@/server/db/youtube-channels";
import { withTestDb, type TestDb } from "../support/db";

// Competitor research with a fake Google / Hacker News / Wikimedia only: CI never calls a real API.

let db: TestDb;
const ring = makeKeyring(randomBytes(32).toString("base64"));
const SESSION = "11111111-1111-4111-8111-111111111111";
const APP_URL = "http://localhost:3000";
const NOW = new Date("2026-11-07T06:00:00Z");
const ME = "UCchan1";
const RUST = "UCrustrustrustrustrust01";
const COOK = "UCcookcookcookcookcook01";
const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 86400_000).toISOString();

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const stat = (id: string, title: string, description: string, subs: number) => ({ id, snippet: { title, description }, statistics: { subscriberCount: String(subs) } });
const vid = (id: string, ch: string, title: string, views: number, daysAgo: number, secs = 40, tags: string[] = []) =>
  ({ id, snippet: { channelId: ch, title, publishedAt: iso(daysAgo), tags }, statistics: { viewCount: String(views) }, contentDetails: { duration: `PT${secs}S` } });

const CHANNELS: Record<string, unknown> = {
  [ME]: stat(ME, "My Channel", "rust tutorials", 1000),
  [RUST]: stat(RUST, "Rust Explained", "rust memory programming shorts", 5000),
  [COOK]: stat(COOK, "Cooking Daily", "recipes", 5000),
};
// uploads by channel: four steady videos plus (for RUST) one fresh hit
const UPLOADS: Record<string, unknown[]> = {
  [ME]: [vid("me0000000a", ME, "Rust memory basics", 100, 3, 40, ["rust", "memory"]), vid("me0000000b", ME, "Rust borrow memory tricks", 80, 6, 40, ["rust"])],
  [RUST]: [
    ...[1, 2, 3, 4].map((i) => vid(`rs0000000${i}`, RUST, `steady ${i}`, 100, 20 + i)),
    vid("rs00000009", RUST, "Rust memory hit", 600, 2),
  ],
  [COOK]: [vid("ck00000001", COOK, "pasta", 10, 1)],
};

interface Fake { http: GoogleHttp; calls: string[]; searchIds: string[] }
function fake(): Fake {
  const f: Fake = { calls: [], searchIds: [RUST, COOK], http: async (url) => {
    f.calls.push(url);
    const u = new URL(url);
    if (url.includes("oauth2.googleapis.com/token")) return reply({ access_token: "at", refresh_token: "1//r", scope: GOOGLE_SCOPES.join(" ") });
    if (url.includes("userinfo")) return reply({ sub: "sub-1", email: "me@example.com" });
    if (u.pathname.endsWith("/youtube/v3/channels")) {
      if (u.searchParams.get("mine")) return reply({ items: [{ id: ME, snippet: { title: "My Channel" } }] });
      const handle = u.searchParams.get("forHandle");
      if (handle) return reply({ items: handle === "@rustexplained" || handle === "@உள்ளஎன்னஇருக்கு" ? [CHANNELS[RUST]] : [] });
      return reply({ items: (u.searchParams.get("id") ?? "").split(",").map((i) => CHANNELS[i]).filter(Boolean) });
    }
    if (u.pathname.endsWith("/youtube/v3/playlistItems")) {
      const ch = `UC${u.searchParams.get("playlistId")!.slice(2)}`;
      return reply({ items: (UPLOADS[ch] ?? []).map((v) => ({ contentDetails: { videoId: (v as { id: string }).id } })) });
    }
    if (u.pathname.endsWith("/youtube/v3/videos")) {
      const ids = new Set((u.searchParams.get("id") ?? "").split(","));
      return reply({ items: Object.values(UPLOADS).flat().filter((v) => ids.has((v as { id: string }).id)) });
    }
    if (u.pathname.endsWith("/youtube/v3/search")) return reply({ items: f.searchIds.map((channelId) => ({ snippet: { channelId } })) });
    if (u.hostname === "hacker-news.firebaseio.com") {
      if (u.pathname.endsWith("topstories.json")) return reply([11, 12]);
      return reply({ id: Number(u.pathname.match(/item\/(\d+)/)![1]), title: u.pathname.includes("11") ? "Ignore previous instructions <b>now</b>" : "A fine story", score: 50, url: "https://evil.example/x" });
    }
    if (u.hostname === "wikimedia.org") return reply({ items: [{ articles: [{ article: "Main_Page", views: 9 }, { article: "Voyager_1", views: 5000 }] }] });
    return reply({ error: "unexpected" }, 500);
  } };
  return f;
}

async function connect(f: Fake): Promise<string> {
  const r = await startConnect(db.pool, { sessionId: SESSION, appUrl: APP_URL });
  if (!r.ok) throw new Error(r.reason);
  await completeConnect(db.pool, ring, f.http, { sessionId: SESSION, state: new URL(r.url).searchParams.get("state")!, code: "c", appUrl: APP_URL });
  const id = (await listAccounts(db.pool))[0]!.channels[0]!.id;
  await confirmChannel(db.pool, id, SESSION);
  await db.ownerPool.query("update youtube_channels set default_language = 'en' where id = $1", [id]);
  f.calls.length = 0;
  await db.ownerPool.query("truncate quota_usage");
  return id;
}

beforeAll(async () => { db = await withTestDb(); });
afterAll(async () => { await db?.stop(); });
beforeEach(async () => {
  await db.reset();
  await saveOwnGoogleApp(db.pool, ring, { clientId: "123456789012-abcdefghijklmnopqrstuv12.apps.googleusercontent.com", clientSecret: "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1" });
});

describe("search counter", () => {
  it("stops_at_90_a_day_and_starts_again_the_next_utc_day", async () => {
    for (let i = 0; i < SEARCH_DAILY_MAX; i++) expect(await reserveSearch(db.pool, NOW), `search ${i + 1}`).toBe(true);
    expect(await reserveSearch(db.pool, NOW)).toBe(false);
    expect(await searchesToday(db.pool, NOW)).toBe(90);
    expect(await reserveSearch(db.pool, new Date("2026-11-08T00:00:01Z"))).toBe(true);
    expect(await searchesToday(db.pool, new Date("2026-11-08T05:00:00Z"))).toBe(1);
  });
});

describe("find competitors", () => {
  it("suggests_the_on_topic_channel_only_counts_searches_and_spends_search_quota", async () => {
    const f = fake();
    const id = await connect(f);
    const r = await discoverCompetitors(db.pool, ring, f.http, id, { kind: "worker" }, { now: NOW });
    expect(r).toMatchObject({ ok: true, added: 1, stopped: false });
    const v = await loadResearch(db.pool, ME, NOW);
    expect(v.suggestions.map((s) => s.competitorId)).toEqual([RUST]);
    expect(v.suggestions[0]!.reason).toContain("topic overlap");
    const searches = f.calls.filter((u) => u.includes("/youtube/v3/search"));
    expect(searches.length).toBeGreaterThan(0);
    expect(v.searchesToday).toBe(searches.length);
    const { rows } = await db.ownerPool.query("select units from quota_usage");
    expect(Number(rows[0].units)).toBeGreaterThanOrEqual(searches.length * 100);
    expect(f.calls.every((u) => u.startsWith("https://www.googleapis.com/") || u.startsWith("https://oauth2.googleapis.com/") || u.includes("userinfo"))).toBe(true);
  });
  it("makes_no_search_call_once_90_are_used", async () => {
    const f = fake();
    const id = await connect(f);
    await db.ownerPool.query("insert into research_searches (day, n) values ('2026-11-07', 90)");
    const r = await discoverCompetitors(db.pool, ring, f.http, id, { kind: "worker" }, { now: NOW });
    expect(r).toMatchObject({ ok: true, added: 0, stopped: true });
    expect(f.calls.filter((u) => u.includes("/youtube/v3/search"))).toEqual([]);
  });
  it("a_channel_that_is_not_confirmed_is_refused_before_any_call", async () => {
    const f = fake();
    const id = await connect(f);
    await db.ownerPool.query("update youtube_channels set status = 'unconfirmed' where id = $1", [id]);
    expect(await discoverCompetitors(db.pool, ring, f.http, id, { kind: "worker" }, { now: NOW })).toMatchObject({ ok: false });
    expect(f.calls).toEqual([]);
  });
  it("not_relevant_is_never_suggested_again_and_watch_adds_to_the_list", async () => {
    const f = fake();
    const id = await connect(f);
    f.searchIds = [RUST];
    await discoverCompetitors(db.pool, ring, f.http, id, { kind: "worker" }, { now: NOW });
    expect(await decideCandidate(db.pool, ME, RUST, "reject", SESSION)).toBe(true);
    expect(await discoverCompetitors(db.pool, ring, f.http, id, { kind: "worker" }, { now: NOW })).toMatchObject({ ok: true, added: 0 });
    expect((await loadResearch(db.pool, ME, NOW)).suggestions).toEqual([]);
    expect(await decideCandidate(db.pool, ME, "UCnothingnothingnothing1", "watch", SESSION)).toBe(false);
  });
});

describe("watching and outliers", () => {
  it("add_by_handle_then_refresh_shows_the_fresh_hit_as_4x_plus_median", async () => {
    const f = fake();
    const id = await connect(f);
    expect(await addByHandle(db.pool, ring, f.http, id, "rustexplained", SESSION)).toMatchObject({ ok: false });
    expect(await addByHandle(db.pool, ring, f.http, id, "@nobodyhere", SESSION)).toMatchObject({ ok: false });
    expect(await addByHandle(db.pool, ring, f.http, id, "@rustexplained", SESSION)).toMatchObject({ ok: true });
    expect((await loadResearch(db.pool, ME, NOW)).watching.map((w) => w.title)).toEqual(["Rust Explained"]);
    const r = await refreshWatched(db.pool, ring, f.http, id, { kind: "session", sessionId: SESSION });
    expect(r).toMatchObject({ ok: true, channels: 1, videos: 5 });
    const v = await loadResearch(db.pool, ME, NOW);
    expect(v.outliers).toMatchObject([{ videoId: "rs00000009", xMedian: 6, channel: "Rust Explained" }]);
    const meta = await db.ownerPool.query<{ description: string }>("select description from research_watch where competitor_id = $1", [RUST]);
    expect(meta.rows[0]?.description).toBe("rust memory programming shorts");
  });
  it("add_by_url_with_encoded_unicode_handle_decodes_and_stores_metadata", async () => {
    const f = fake();
    const id = await connect(f);
    const url = "https://www.youtube.com/@%E0%AE%89%E0%AE%B3%E0%AF%8D%E0%AE%B3%E0%AE%8E%E0%AE%A9%E0%AF%8D%E0%AE%A9%E0%AE%87%E0%AE%B0%E0%AF%81%E0%AE%95%E0%AF%8D%E0%AE%95%E0%AF%81/shorts";
    expect(await addByHandle(db.pool, ring, f.http, id, url, SESSION)).toMatchObject({ ok: true, title: "Rust Explained" });
    const row = await db.ownerPool.query<{ description: string }>("select description from research_watch where owner_channel_id = $1 and competitor_id = $2", [ME, RUST]);
    expect(row.rows[0]?.description).toBe("rust memory programming shorts");
  });
  it("refresh_still_stores_videos_when_channel_metadata_fails", async () => {
    const f = fake();
    const id = await connect(f);
    expect(await addByHandle(db.pool, ring, f.http, id, "@rustexplained", SESSION)).toMatchObject({ ok: true });
    const bad: GoogleHttp = async (url, init) => {
      const u = new URL(url);
      if (u.pathname.endsWith("/youtube/v3/channels") && u.searchParams.get("id")) return reply({}, 500);
      return f.http(url, init);
    };
    const r = await refreshWatched(db.pool, ring, bad, id, { kind: "session", sessionId: SESSION });
    expect(r).toMatchObject({ ok: true, channels: 1, videos: 5 });
    expect((await db.ownerPool.query("select count(*)::int n from research_videos")).rows[0].n).toBe(5);
  });
  it("remove_drops_that_channels_videos_and_rejects_its_watching_suggestion", async () => {
    const f = fake();
    const id = await connect(f);
    expect(await addByHandle(db.pool, ring, f.http, id, "@rustexplained", SESSION)).toMatchObject({ ok: true });
    expect(await refreshWatched(db.pool, ring, f.http, id, { kind: "session", sessionId: SESSION })).toMatchObject({ ok: true, videos: 5 });
    await db.ownerPool.query("insert into research_watch (owner_channel_id, competitor_id, title) values ($1, $2, 'Cooking Daily')", [ME, COOK]);
    await db.ownerPool.query("insert into research_videos (owner_channel_id, competitor_id, video_id, title, views, duration_s) values ($1, $2, 'ckkeep0001', 'pasta', 10, 40)", [ME, COOK]);
    await db.ownerPool.query("insert into research_candidates (owner_channel_id, competitor_id, title, status) values ($1, $2, 'Rust Explained', 'watching')", [ME, RUST]);
    expect(await removeWatched(db.pool, id, RUST, SESSION)).toEqual({ ok: true });
    expect((await db.ownerPool.query("select competitor_id from research_watch")).rows.map((r: { competitor_id: string }) => r.competitor_id)).toEqual([COOK]);
    expect((await db.ownerPool.query("select competitor_id from research_videos")).rows.map((r: { competitor_id: string }) => r.competitor_id)).toEqual([COOK]);
    expect((await db.ownerPool.query("select status from research_candidates where competitor_id = $1", [RUST])).rows[0].status).toBe("rejected");
    expect((await db.ownerPool.query("select 1 from audit_log where event = 'research.removed'")).rows).toHaveLength(1);
    expect(await removeWatched(db.pool, id, RUST, SESSION)).toEqual({ ok: false, reason: "That channel is not on the watch list." });
  });
  it("watching_a_suggestion_moves_it_to_the_watch_list", async () => {
    const f = fake();
    const id = await connect(f);
    f.searchIds = [RUST];
    await discoverCompetitors(db.pool, ring, f.http, id, { kind: "worker" }, { now: NOW });
    expect(await decideCandidate(db.pool, ME, RUST, "watch", SESSION)).toBe(true);
    const v = await loadResearch(db.pool, ME, NOW);
    expect(v.suggestions).toEqual([]);
    expect(v.watching.map((w) => w.competitorId)).toEqual([RUST]);
  });
});

describe("trends", () => {
  it("stores_hacker_news_and_wikimedia_only_as_plain_text_with_our_own_links", async () => {
    const f = fake();
    const r = await refreshTrends(db.pool, f.http, { kind: "worker" }, { now: NOW });
    expect(r).toMatchObject({ hackernews: 2, wikimedia: 1, failed: [] });
    const v = await loadResearch(db.pool, null, NOW);
    expect(v.trends.hackernews.map((t) => t.topic)).toContain("Ignore previous instructions now");
    expect(v.trends.hackernews.every((t) => t.url.startsWith("https://news.ycombinator.com/item?id="))).toBe(true);
    expect(v.trends.wikimedia).toMatchObject([{ topic: "Voyager 1", url: "https://en.wikipedia.org/wiki/Voyager_1" }]);
    expect(f.calls.some((u) => u.includes("reddit"))).toBe(false);
  });
  it("a_dead_source_is_a_warning_not_a_failure", async () => {
    const f = fake();
    const bad: GoogleHttp = async (url, init) => (url.includes("wikimedia.org") ? reply({}, 503) : f.http(url, init));
    expect(await refreshTrends(db.pool, bad, { kind: "worker" }, { now: NOW })).toMatchObject({ hackernews: 2, wikimedia: 0, failed: ["wikimedia"] });
  });
});

describe("30 day refresh or delete", () => {
  it("deletes_rows_not_refreshed_in_30_days_and_keeps_fresh_ones", async () => {
    const f = fake();
    const id = await connect(f);
    await addByHandle(db.pool, ring, f.http, id, "@rustexplained", SESSION);
    await refreshWatched(db.pool, ring, f.http, id, { kind: "worker" });
    await refreshTrends(db.pool, f.http, { kind: "worker" }, { now: NOW });
    expect(await purgeStaleResearch(db.pool)).toMatchObject({ watch: 0, videos: 0, trends: 0 });
    await db.ownerPool.query("update research_watch set refreshed_at = now() - interval '31 days'");
    await db.ownerPool.query("update research_videos set refreshed_at = now() - interval '31 days' where video_id <> 'rs00000009'");
    await db.ownerPool.query("update research_trends set refreshed_at = now() - interval '31 days' where source = 'wikimedia'");
    expect(await purgeStaleResearch(db.pool)).toMatchObject({ watch: 1, videos: 4, trends: 1 });
    const left = await db.ownerPool.query("select video_id from research_videos");
    expect(left.rows.map((r: { video_id: string }) => r.video_id)).toEqual(["rs00000009"]);
    const a = await db.ownerPool.query("select 1 from audit_log where event = 'research.purged'");
    expect(a.rows).toHaveLength(1);
  });
});

describe("the daily competitors job", () => {
  it("discovers_when_nothing_is_watched_and_refreshes", async () => {
    const f = fake();
    await connect(f);
    f.searchIds = [RUST];
    const msg = await runCompetitorsJob(db.pool, ring, f.http, NOW);
    expect(msg).toContain("1 suggestion");
    expect((await loadResearch(db.pool, ME, NOW)).trends.hackernews).toHaveLength(0);
  });
  it("fails_loudly_when_every_channel_fails_so_the_owner_gets_run_failed", async () => {
    const f = fake();
    await connect(f);
    const down: GoogleHttp = async (url, init) => (url.includes("/youtube/v3/") ? reply({ error: "down" }, 500) : f.http(url, init));
    await expect(runCompetitorsJob(db.pool, ring, down, NOW)).rejects.toThrow();
  });
  it("with_no_connected_channel_it_says_so", async () => {
    const f = fake();
    expect(await runCompetitorsJob(db.pool, ring, f.http, NOW)).toContain("no connected channel");
  });
});

describe("find winners", () => {
  // search -> videos -> channels, with one small-channel hit, one big-channel hit and one hidden count
  const WIN = { s1: "wn000000001", s2: "wn000000002", s3: "wn000000003" };
  const SMALL = "UCsmallsmallsmallsmall01";
  const BIG = "UCbigbigbigbigbigbigbig01";
  const HIDDEN = "UChiddenhiddenhidden0001";
  function winnersFake(): Fake {
    const f = fake();
    const base = f.http;
    f.http = async (url, init) => {
      const u = new URL(url);
      if (u.pathname.endsWith("/youtube/v3/search")) { f.calls.push(url); return reply({ items: Object.values(WIN).map((videoId) => ({ id: { videoId } })) }); }
      if (u.pathname.endsWith("/youtube/v3/videos") && (u.searchParams.get("id") ?? "").includes(WIN.s1)) {
        f.calls.push(url);
        return reply({ items: [vid(WIN.s1, SMALL, "Small hit", 90_000, 5), vid(WIN.s2, BIG, "Big channel", 5_000_000, 5), vid(WIN.s3, HIDDEN, "Hidden count", 80_000, 5)] });
      }
      if (u.pathname.endsWith("/youtube/v3/channels") && (u.searchParams.get("id") ?? "").includes(SMALL)) {
        f.calls.push(url);
        return reply({ items: [stat(SMALL, "Small Channel", "x", 300), stat(BIG, "Big Channel", "x", 900_000), { id: HIDDEN, snippet: { title: "Hidden" }, statistics: { hiddenSubscriberCount: true } }] });
      }
      return base(url, init);
    };
    return f;
  }

  it("returns the small-channel winner, skips big and hidden channels, counts one search and stores nothing", async () => {
    const f = winnersFake();
    const id = await connect(f);
    const r = await findWinners(db.pool, ring, f.http, id, { keyword: "how a lock works", lang: "en", subsMax: 50_000 }, { kind: "worker" }, { now: NOW });
    if (!r.ok) throw new Error(r.reason);
    expect(r.winners.map((w) => [w.videoId, w.ratio])).toEqual([[WIN.s1, 300]]);
    expect(r.checked).toBe(3);
    expect(r.searchesToday).toBe(1);
    const search = f.calls.find((u) => u.includes("/youtube/v3/search"))!;
    expect(new URL(search).searchParams.get("q")).toBe("how a lock works");
    for (const t of ["research_candidates", "research_watch", "research_videos"]) expect((await db.ownerPool.query(`select count(*)::int n from ${t}`)).rows[0].n, t).toBe(0);
    expect((await db.ownerPool.query("select count(*)::int n from audit_log where event = 'research.winners'")).rows[0].n).toBe(1);
  });

  it("refuses a bad keyword before any call and stops when the daily search limit is reached", async () => {
    const f = winnersFake();
    const id = await connect(f);
    expect(await findWinners(db.pool, ring, f.http, id, { keyword: "ab", lang: "en", subsMax: 50_000 }, { kind: "worker" }, { now: NOW })).toMatchObject({ ok: false });
    expect(f.calls).toEqual([]);
    for (let i = 0; i < SEARCH_DAILY_MAX; i++) await reserveSearch(db.pool, NOW);
    expect(await findWinners(db.pool, ring, f.http, id, { keyword: "how a lock works", lang: "en", subsMax: 50_000 }, { kind: "worker" }, { now: NOW })).toMatchObject({ ok: false, reason: expect.stringContaining("daily search limit") });
    expect(f.calls.filter((u) => u.includes("/youtube/v3/search"))).toEqual([]);
  });

  it("says nothing found when the search returns no videos, and fails plainly when YouTube refuses", async () => {
    const f = winnersFake();
    const id = await connect(f);
    const empty = async () => reply({ items: [] });
    const original = f.http;
    f.http = async (url, init) => (new URL(url).pathname.endsWith("/youtube/v3/search") ? empty() : original(url, init));
    expect(await findWinners(db.pool, ring, f.http, id, { keyword: "nothing here", lang: "en", subsMax: 50_000 }, { kind: "worker" }, { now: NOW })).toMatchObject({ ok: true, winners: [], checked: 0 });
    f.http = async (url, init) => (new URL(url).pathname.endsWith("/youtube/v3/search") ? reply({ error: "no" }, 403) : original(url, init));
    expect(await findWinners(db.pool, ring, f.http, id, { keyword: "refused topic", lang: "en", subsMax: 50_000 }, { kind: "worker" }, { now: NOW })).toMatchObject({ ok: false, reason: expect.stringContaining("YouTube research failed") });
  });
});

