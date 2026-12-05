import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { makeKeyring } from "@/server/core/vault-crypto";
import { GOOGLE_SCOPES, quotaDay } from "@/server/core/youtube-oauth";
import { saveOwnGoogleApp } from "@/server/db/google-app";
import { getSecret, hasSecret } from "@/server/db/vault";
import { FILE_CHANGED_MESSAGE, StoredFileError } from "@/server/storage/hash-file";
import { completeConnect, confirmChannel, listAccounts, startConnect, type GoogleHttp } from "@/server/db/youtube-channels";
import type { UploadTarget } from "@/server/providers/uploader";
import { youtubeStore } from "@/server/db/youtube-store";
import { askYouTube, CHUNK_BYTES, createYouTubeUploader, sessionSecretName } from "@/server/providers/uploader/youtube";
import { withTestDb, type TestDb } from "../support/db";
import { waitFor } from "./helpers/stage-env";

let db: TestDb;
const ring = makeKeyring(randomBytes(32).toString("base64"));
const SESSION = "11111111-1111-4111-8111-111111111111";
const APP_URL = "http://localhost:3000";
const UPLOAD = "0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee";
const SESSION_URI = "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=SECRET-SESSION-ID";
const ACCESS = "ya29.SECRET-ACCESS-TOKEN";
const BYTES = Buffer.from("0123456789"); // 10 bytes: with chunkBytes 4 that is two chunks of 4 and a final of 2

const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });

interface Call { url: string; method: string; headers: Record<string, string>; body: string }
interface Server {
  calls: Call[];
  init?: () => Response;
  chunk?: (n: number, range: string) => Response;
  list?: () => Response;
  throwOnChunk?: number;
  thumb?: () => Response;
  /** Answer to the n-th "how much do you have?" question (default: 503 = unknown). */
  status?: (n: number) => Response;
  http: GoogleHttp;
}
// A fake Google. Nothing here touches the network.
function server(o: Partial<Pick<Server, "init" | "chunk" | "list" | "throwOnChunk" | "thumb" | "status">> = {}): Server {
  const s: Server = { calls: [], ...o, http: async () => reply({}) };
  let chunks = 0;
  let asks = 0;
  s.http = async (url, init) => {
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    s.calls.push({ url, method: init?.method ?? "GET", headers, body: init?.body === undefined ? "" : Buffer.from(init.body as Buffer).toString("utf8") });
    if (url.includes("oauth2.googleapis.com/token")) return reply({ access_token: ACCESS, refresh_token: "r", scope: GOOGLE_SCOPES.join(" ") });
    if (url.includes("userinfo")) return reply({ sub: "sub-1", email: "me@example.com" });
    if (url.includes("/youtube/v3/channels")) return reply({ items: [{ id: "UCchan1", snippet: { title: "My Channel" } }] });
    if (url.includes("&part=snippet")) return s.init ? s.init() : reply({}, 200, { location: SESSION_URI });
    if (url.includes("upload_id=") && /^bytes \*\//.test(headers["content-range"] ?? "")) {
      asks++;
      return s.status ? s.status(asks) : reply("boom", 503);
    }
    if (url.includes("upload_id=")) {
      chunks++;
      if (s.throwOnChunk === chunks) throw new TypeError("socket hang up");
      const range = headers["content-range"]!;
      const end = Number(/-(\d+)\//.exec(range)![1]);
      const total = Number(/\/(\d+)$/.exec(range)![1]);
      if (s.chunk) return s.chunk(chunks, range);
      return end + 1 === total ? reply({ id: "vid123" }, 200) : reply("", 308, { range: `bytes=0-${end}` });
    }
    if (url.includes("/youtube/v3/thumbnails/set")) return s.thumb ? s.thumb() : reply({ items: [{}] });
    if (url.includes("/youtube/v3/videos?part=status")) return s.list ? s.list() : reply({ items: [{ status: { privacyStatus: "private" } }] });
    throw new Error(`unexpected url ${url}`);
  };
  return s;
}
const insertCalls = (s: Server) => s.calls.filter((c) => c.url.includes("&part=snippet"));
const putCalls = (s: Server) => s.calls.filter((c) => c.method === "PUT" && !c.headers["content-range"]!.startsWith("bytes */"));
const askCalls = (s: Server) => s.calls.filter((c) => c.method === "PUT" && c.headers["content-range"]!.startsWith("bytes */"));

let rowId: string;
beforeAll(async () => {
  db = await withTestDb();
});
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.ownerPool.query("truncate google_accounts, youtube_channels, oauth_states, quota_usage, google_apps, secrets, audit_log, upload_log cascade");
  await saveOwnGoogleApp(db.pool, ring, { clientId: "123456789012-abcdefghijklmnopqrstuv12.apps.googleusercontent.com", clientSecret: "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1" });
  const st = await startConnect(db.pool, { sessionId: SESSION, appUrl: APP_URL });
  if (!st.ok) throw new Error(st.reason);
  await completeConnect(db.pool, ring, server().http, { sessionId: SESSION, state: new URL(st.url).searchParams.get("state")!, code: "c", appUrl: APP_URL });
  rowId = (await listAccounts(db.pool))[0]!.channels[0]!.id;
  await confirmChannel(db.pool, rowId, SESSION);
  await db.ownerPool.query("truncate quota_usage");
  clock = fakeTime();
});

function target(o: { visibility?: "private" | "unlisted" | "public"; publishAt?: string | null; stream?: () => Readable; bytes?: number } = {}): UploadTarget {
  return {
    videoId: "v", filePath: "x.mp4", fileSha256: "0".repeat(64), bytes: o.bytes ?? BYTES.length, channelId: "UCchan1", channelRowId: rowId,
    details: { title: "My title", description: "desc", tags: ["a", "b"], categoryId: 27, language: "en", madeForKids: false, synthetic: true },
    visibility: o.visibility ?? "private", publishAt: o.publishAt ?? null, preFinal: async () => null,
    open: async () => (o.stream ? o.stream() : Readable.from([BYTES.subarray(0, 3), BYTES.subarray(3, 9), BYTES.subarray(9)])),
  };
}
// A fake clock: waits pass at once and move the clock, so 30 minutes of retrying take no real time.
function fakeTime() {
  const t = { at: 0, sleeps: [] as number[] };
  return { ...t, get now() { return t.at; }, sleeps: t.sleeps, deps: { now: () => t.at, sleep: async (ms: number, signal: AbortSignal) => { if (signal.aborted) throw new Error("aborted"); t.sleeps.push(ms); t.at += ms; } } };
}
let clock = fakeTime();
const uploader = (s: Server, o: { chunkBytes?: number; store?: ReturnType<typeof youtubeStore> } = {}) =>
  createYouTubeUploader({ store: o.store ?? youtubeStore(db.pool, ring), http: s.http, chunkBytes: o.chunkBytes ?? 4, ...clock.deps });
const progress = () => {
  const seen: number[] = [];
  const notes: unknown[] = [];
  return { seen, notes, fn: async (n: number, note?: unknown) => { seen.push(n); if (note) notes.push(note); } };
};
const go = (s: Server, t: UploadTarget, p = progress()) => uploader(s).upload(UPLOAD, p.fn, new AbortController().signal, t);
const logOf = async () => (await db.ownerPool.query("select event from upload_log where upload_id = $1 order by id", [UPLOAD])).rows.map((r: { event: string }) => r.event);

describe("youtube uploader", () => {
  it("uploads in chunks, sends the approved fields, stores the session in the vault, reads the privacy back", async () => {
    const s = server();
    const p = progress();
    const out = await go(s, target({ visibility: "private", publishAt: "2030-01-01T10:00:00Z" }), p);
    expect(out).toEqual({ kind: "uploaded", youtubeId: "vid123" });
    const init = insertCalls(s)[0]!;
    expect(init.headers.authorization).toBe(`Bearer ${ACCESS}`);
    expect(init.headers["x-upload-content-length"]).toBe("10");
    expect(JSON.parse(init.body)).toEqual({
      snippet: { title: "My title", description: "desc", tags: ["a", "b"], categoryId: "27", defaultLanguage: "en" },
      status: { privacyStatus: "private", selfDeclaredMadeForKids: false, containsSyntheticMedia: true, publishAt: "2030-01-01T10:00:00.000Z" },
    });
    expect(putCalls(s).map((c) => [c.headers["content-range"], c.body])).toEqual([["bytes 0-3/10", "0123"], ["bytes 4-7/10", "4567"], ["bytes 8-9/10", "89"]]);
    expect(p.seen[0]).toBe(1);
    expect(p.seen.at(-1)).toBe(10);
    expect(await hasSecret(db.pool, sessionSecretName(UPLOAD))).toBe(false); // a clear end deletes the session address
    expect(await logOf()).toEqual(["sent_title: My title", "session_opened", "readback_ok: private"]);
    // insert (1600) + read-back (1) are reserved before their calls
    expect(Number((await db.ownerPool.query("select units from quota_usage where day = $1", [quotaDay(new Date())])).rows[0].units)).toBe(1601);
  });

  it("sends no publishAt unless the video is private and scheduled", async () => {
    const s = server();
    await go(s, target({ visibility: "unlisted", publishAt: null }));
    expect(JSON.parse(insertCalls(s)[0]!.body).status).toEqual({ privacyStatus: "unlisted", selfDeclaredMadeForKids: false, containsSyntheticMedia: true });
  });

  it("a clear 4xx at the start is a failed outcome with a plain reason and nothing is sent", async () => {
    const s = server({ init: () => reply({ error: { errors: [{ reason: "quotaExceeded" }] } }, 403) });
    expect(await go(s, target())).toEqual({ kind: "failed", reason: "YouTube says the daily quota is used up" });
    expect(putCalls(s)).toHaveLength(0);
  });

  it("a 4xx on a chunk is a clear failed outcome", async () => {
    const s = server({ chunk: (n) => (n === 2 ? reply({ error: { errors: [{ reason: "invalidMetadata" }] } }, 400) : reply("", 308, { range: "bytes=0-3" })) });
    expect(await go(s, target())).toEqual({ kind: "failed", reason: "YouTube refused the title, description or tags" });
    expect(await hasSecret(db.pool, sessionSecretName(UPLOAD))).toBe(false);
  });

  it("a 5xx after bytes started throws (unclear) after reporting progress, and nothing is sent twice", async () => {
    const s = server({ chunk: (n) => (n === 2 ? reply("boom", 503) : reply("", 308, { range: "bytes=0-3" })) });
    const p = progress();
    await expect(go(s, target(), p)).rejects.toThrow(/did not confirm/);
    expect(await getSecret(db.pool, ring, sessionSecretName(UPLOAD))).toBe(SESSION_URI); // kept for the human check
    expect(p.seen[0]).toBe(1);
    expect(putCalls(s)).toHaveLength(2);
    expect(insertCalls(s)).toHaveLength(1);
  });

  it("a socket reset or timeout on the very first chunk is unclear too (progress was already reported)", async () => {
    const s = server({ throwOnChunk: 1 });
    const p = progress();
    await expect(go(s, target({ bytes: 3, stream: () => Readable.from([BYTES.subarray(0, 3)]) }), p)).rejects.toThrow(/did not confirm/);
    // the first report is 1; the liveness report before the final PUT repeats it; never lower
    expect(p.seen[0]).toBe(1);
    expect(p.seen.every((n, i) => i === 0 || n >= p.seen[i - 1]!)).toBe(true);
    expect(putCalls(s)).toHaveLength(1);
  });

  it("a final answer with no video id is unclear, never success", async () => {
    const s = server({ chunk: (n, range) => (range.includes("8-9") ? reply({}, 200) : reply("", 308, { range: `bytes=0-${n * 4 - 1}` })) });
    await expect(go(s, target())).rejects.toThrow(/no video id/);
  });

  it("swapped file bytes fail the upload and the final chunk is never sent", async () => {
    const bad = () => new Readable({ read() { this.push(BYTES.subarray(0, 9)); this.destroy(new StoredFileError(FILE_CHANGED_MESSAGE)); } });
    const s = server();
    expect(await go(s, target({ stream: bad }))).toMatchObject({ kind: "failed", reason: expect.stringMatching(/changed after it was approved/) });
    expect(putCalls(s).every((c) => !c.headers["content-range"]!.endsWith("-9/10"))).toBe(true);
  });

  it("a read problem that is not a hash mismatch is not called 'file changed'", async () => {
    const slow = () => new Readable({ read() { this.push(BYTES.subarray(0, 9)); this.destroy(new StoredFileError("reading the file took too long")); } });
    const s = server();
    const out = await go(s, target({ stream: slow }));
    expect(out).toMatchObject({ kind: "failed", reason: expect.stringMatching(/could not be read/) });
    expect(JSON.stringify(out)).not.toMatch(/changed/);
    expect(putCalls(s).every((c) => !c.headers["content-range"]!.endsWith("-9/10"))).toBe(true);
  });

  it("any answer to the final PUT other than 200/201 is unclear, a 4xx included", async () => {
    const s = server({ chunk: (n, range) => (range.includes("8-9") ? reply({ error: { errors: [{ reason: "forbidden" }] } }, 403) : reply("", 308, { range: `bytes=0-${n * 4 - 1}` })) });
    await expect(go(s, target())).rejects.toThrow(/did not confirm/);
    expect(await hasSecret(db.pool, sessionSecretName(UPLOAD))).toBe(true);
  });

  it("stops before the final chunk when the recheck says no (clear failure, nothing finalised, session deleted)", async () => {
    const s = server();
    const t = { ...target(), preFinal: async () => "approval_changed" };
    expect(await go(s, t)).toMatchObject({ kind: "failed", reason: expect.stringMatching(/approval changed/) });
    expect(putCalls(s).every((c) => !c.headers["content-range"]!.endsWith("-9/10"))).toBe(true);
    expect(await hasSecret(db.pool, sessionSecretName(UPLOAD))).toBe(false);
  });

  it("keeps reporting progress while a request is in flight (a long final PUT is not a stall)", async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const s = server();
    const base = s.http;
    s.http = async (url, init) => {
      if (init?.method === "PUT" && (init.headers as Record<string, string>)["content-range"]?.includes("8-9")) await hold;
      return base(url, init);
    };
    const p = progress();
    const pending = createYouTubeUploader({ store: youtubeStore(db.pool, ring), http: s.http, chunkBytes: 4, heartbeatMs: 10 }).upload(UPLOAD, p.fn, new AbortController().signal, target());
    await waitFor(async () => p.seen.length > 5, "heartbeats arrive while the final PUT is held");
    const during = p.seen.length;
    release();
    expect(await pending).toEqual({ kind: "uploaded", youtubeId: "vid123" });
    expect(during).toBeGreaterThan(4); // 1, 4, 8 and several heartbeats
  });

  it("a heartbeat tick during the read-back does not abort it", async () => {
    const s = server({ list: () => reply({ items: [{ status: { privacyStatus: "private" } }] }) });
    const base = s.http;
    s.http = async (url, init) => {
      if (url.includes("/youtube/v3/thumbnails/set")) return s.thumb ? s.thumb() : reply({ items: [{}] });
    if (url.includes("/youtube/v3/videos?part=status")) await new Promise((r) => setTimeout(r, 60)); // several ticks pass here
      return base(url, init);
    };
    const p = progress();
    const out = await createYouTubeUploader({ store: youtubeStore(db.pool, ring), http: s.http, chunkBytes: 4, heartbeatMs: 10 }).upload(UPLOAD, p.fn, new AbortController().signal, target());
    expect(out).toEqual({ kind: "uploaded", youtubeId: "vid123" });
    expect(await logOf()).toContain("readback_ok: private");
    // heartbeats never go backwards
    const nums = p.seen;
    expect(nums.every((n, i) => i === 0 || n >= nums[i - 1]!)).toBe(true);
  });

  it("refuses without quota: nothing is called at YouTube", async () => {
    await db.ownerPool.query("insert into quota_usage (day, units) values ($1, 7000)", [quotaDay(new Date())]);
    const s = server();
    expect(await go(s, target())).toMatchObject({ kind: "failed", reason: expect.stringMatching(/quota/) });
    expect(insertCalls(s)).toHaveLength(0);
  });

  it("records what YouTube kept when it is not what was approved (still a success: the video exists)", async () => {
    const s = server({ list: () => reply({ items: [{ status: { privacyStatus: "private" } }] }) });
    expect(await go(s, target({ visibility: "public" }))).toEqual({ kind: "uploaded", youtubeId: "vid123" });
    expect(await logOf()).toEqual(["sent_title: My title", "session_opened", "privacy_mismatch: approved=public reported=private"]);
  });

  it("a session address outside googleapis.com is refused and no bytes go there", async () => {
    const s = server({ init: () => reply({}, 200, { location: "https://evil.example/upload?id=1" }) });
    expect((await go(s, target())).kind).toBe("failed");
    expect(putCalls(s)).toHaveLength(0);
  });

  it("an unconfirmed channel never gets a token or a call", async () => {
    await db.ownerPool.query("update youtube_channels set status = 'unconfirmed'");
    const s = server();
    expect((await go(s, target())).kind).toBe("failed");
    expect(insertCalls(s)).toHaveLength(0);
  });

  it("the access token and session address never appear in errors, the upload log or the audit log", async () => {
    const s = server({ chunk: () => reply("boom", 500) });
    let msg = "";
    await go(s, target()).catch((e: Error) => void (msg = e.message));
    const dump = msg + JSON.stringify(await logOf()) + JSON.stringify((await db.ownerPool.query("select detail from audit_log")).rows);
    expect(dump).not.toContain("SECRET");
  });
});

describe("youtube thumbnail", () => {
  const set = (s: Server, png = Buffer.from("PNGDATA")) => uploader(s).setThumbnail!(rowId, "vid123", png, new AbortController().signal);
  it("posts the picture as image/png for that video and spends thumbnail quota", async () => {
    const s = server();
    expect(await set(s)).toEqual({ ok: true });
    const c = s.calls.find((x) => x.url.includes("thumbnails/set"))!;
    expect(c.url).toBe("https://www.googleapis.com/upload/youtube/v3/thumbnails/set?uploadType=media&videoId=vid123");
    expect([c.method, c.headers["content-type"], c.headers.authorization, c.body]).toEqual(["POST", "image/png", `Bearer ${ACCESS}`, "PNGDATA"]);
    expect(Number((await db.ownerPool.query("select coalesce(sum(units), 0)::int n from quota_usage")).rows[0].n)).toBe(50);
  });
  it("a refusal is a plain sentence without the token; over 2 MB is refused before any call", async () => {
    const s = server({ thumb: () => reply({ error: { errors: [{ reason: "forbidden" }] } }, 403) });
    const r = await set(s);
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/verified channel/) });
    expect(JSON.stringify(r)).not.toContain(ACCESS);
    const big = server();
    expect(await set(big, Buffer.alloc(2 * 1024 * 1024 + 1))).toMatchObject({ ok: false, reason: expect.stringMatching(/2 MB/) });
    expect(big.calls).toEqual([]);
  });
});

describe("ask YouTube how much it has", () => {
  const ask = (res: Response | (() => never)) => askYouTube(async () => (typeof res === "function" ? res() : res), SESSION_URI, 10, new AbortController().signal);
  it("ask_youtube_maps_answers", async () => {
    expect(await ask(reply("", 308, { range: "bytes=0-3" }))).toEqual({ kind: "has", next: 4 });
    expect(await ask(reply("", 308))).toEqual({ kind: "has", next: 0 });
    expect(await ask(reply({ id: "abc123" }, 200))).toEqual({ kind: "done", youtubeId: "abc123" });
    expect(await ask(reply({ id: "abc123" }, 201))).toEqual({ kind: "done", youtubeId: "abc123" });
    expect(await ask(reply("", 404))).toEqual({ kind: "gone" });
    expect(await ask(reply("", 410))).toEqual({ kind: "gone" });
    expect(await ask(reply("boom", 503))).toEqual({ kind: "unknown" });
    expect(await ask(() => { throw new TypeError("socket hang up"); })).toEqual({ kind: "unknown" });
    expect(await ask(reply("", 308, { range: "bytes=5-9" }))).toEqual({ kind: "unknown" });
    expect(await ask(reply("", 308, { range: "bytes=0-9" }))).toEqual({ kind: "unknown" });
    expect(await ask(reply({ id: "bad id!" }, 200))).toEqual({ kind: "unknown" });
  });
  it("ask_youtube_sends_an_empty_status_put", async () => {
    const calls: Array<{ url: string; method?: string; headers: Record<string, string> }> = [];
    await askYouTube(async (url, init) => { calls.push({ url, method: init?.method, headers: Object.fromEntries(new Headers(init?.headers).entries()) }); return reply("", 308); }, SESSION_URI, 10, new AbortController().signal);
    expect(calls).toEqual([{ url: SESSION_URI, method: "PUT", headers: { "content-length": "0", "content-range": "bytes */10" } }]);
  });
  it("chunk_is_2_mib_and_256k_multiple", () => {
    expect(CHUNK_BYTES).toBe(2 * 1024 * 1024);
    expect(CHUNK_BYTES % (256 * 1024)).toBe(0);
  });
});

describe("keep trying after a drop (30 minutes)", () => {
  const has = (last?: number) => reply("", 308, last === undefined ? {} : { range: `bytes=0-${last}` });
  const ranges = (s: Server) => putCalls(s).map((c) => c.headers["content-range"]);

  it("drop_in_first_piece_resumes_from_zero", async () => {
    const s = server({ throwOnChunk: 1, status: () => has() });
    expect(await go(s, target())).toEqual({ kind: "uploaded", youtubeId: "vid123" });
    expect(ranges(s)).toEqual(["bytes 0-3/10", "bytes 0-3/10", "bytes 4-7/10", "bytes 8-9/10"]);
    expect(insertCalls(s)).toHaveLength(1);
  });

  it("short_308_resumes_from_youtube_byte", async () => {
    const s = server({ chunk: (n, range) => (n === 2 ? reply("", 308, { range: "bytes=0-5" }) : range.endsWith("/10") && range.includes("-9/") ? reply({ id: "vid123" }) : reply("", 308, { range: `bytes=0-${/-(\d+)\//.exec(range)![1]}` })), status: () => has(5) });
    expect(await go(s, target())).toEqual({ kind: "uploaded", youtubeId: "vid123" });
    expect(ranges(s)).toEqual(["bytes 0-3/10", "bytes 4-7/10", "bytes 6-9/10"]);
    expect(putCalls(s)[2]!.body).toBe("6789");
  });

  it("drop_mid_upload_resumes_from_youtube_byte", async () => {
    const s = server({ throwOnChunk: 2, status: () => has(3) });
    const p = progress();
    expect(await go(s, target(), p)).toEqual({ kind: "uploaded", youtubeId: "vid123" });
    expect(ranges(s)).toEqual(["bytes 0-3/10", "bytes 4-7/10", "bytes 4-7/10", "bytes 8-9/10"]);
    expect(insertCalls(s)).toHaveLength(1);
    expect(p.notes).toEqual([{ waitingUntil: expect.any(Date) }, { sendingFrom: 4 }]);
    expect(p.seen.every((n, i) => i === 0 || n >= p.seen[i - 1]!)).toBe(true);
  });

  it("waits_back_off_5_15_30_60", async () => {
    const s = server({ throwOnChunk: 2, status: (n) => (n <= 4 ? reply("boom", 503) : has(3)) });
    expect((await go(s, target())).kind).toBe("uploaded");
    expect(clock.sleeps).toEqual([5_000, 15_000, 30_000, 60_000, 60_000]);
  });

  it("gives_up_after_30_minutes_as_unclear", async () => {
    const s = server({ throwOnChunk: 2 });
    await expect(go(s, target())).rejects.toThrow(/did not confirm/);
    expect(clock.now).toBeGreaterThanOrEqual(1_800_000);
    expect(clock.now).toBeLessThan(1_860_000);
    expect(await hasSecret(db.pool, sessionSecretName(UPLOAD))).toBe(true);
  });

  it("good_piece_resets_the_budget", async () => {
    // each trouble lasts 5+15+30+60*25 s = 25.8 min; together they pass 30 min, but the good piece between restarts the count
    const s = server({ throwOnChunk: 1, chunk: (n, range) => (n === 3 ? (() => { throw new TypeError("socket hang up"); })() : range.includes("8-9") ? reply({ id: "vid123" }) : reply("", 308, { range: `bytes=0-${/-(\d+)\//.exec(range)![1]}` })),
      status: (n) => (n === 29 ? has() : n === 58 ? has(3) : reply("boom", 503)) });
    expect(await go(s, target())).toEqual({ kind: "uploaded", youtubeId: "vid123" });
    expect(clock.now).toBeGreaterThan(1_800_000);
  });

  it("clear_refusal_is_not_retried", async () => {
    const s = server({ chunk: (n) => (n === 2 ? reply({ error: { errors: [{ reason: "quotaExceeded" }] } }, 403) : reply("", 308, { range: "bytes=0-3" })) });
    expect(await go(s, target())).toEqual({ kind: "failed", reason: "YouTube says the daily quota is used up" });
    expect(clock.sleeps).toEqual([]);
  });

  it("youtube_kept_less_than_reported_is_unclear", async () => {
    const s = server({ throwOnChunk: 3, status: () => has(2) });
    await expect(uploader(s, { chunkBytes: 3 }).upload(UPLOAD, progress().fn, new AbortController().signal, target())).rejects.toThrow(/kept less/);
  });

  it("read_back_uses_fresh_token_after_long_wait", async () => {
    let n = 0;
    const store = { ...youtubeStore(db.pool, ring), accessToken: async () => ({ ok: true as const, accessToken: n++ === 0 ? "tokA" : "tokB" }) };
    const s = server({ throwOnChunk: 1, chunk: (k, range) => (k === 3 ? (() => { throw new TypeError("socket hang up"); })() : range.includes("8-9") ? reply({ id: "vid123" }) : reply("", 308, { range: `bytes=0-${/-(\d+)\//.exec(range)![1]}` })),
      status: (k) => (k === 29 ? has() : k === 58 ? has(3) : reply("boom", 503)) });
    expect(await uploader(s, { store }).upload(UPLOAD, progress().fn, new AbortController().signal, target())).toEqual({ kind: "uploaded", youtubeId: "vid123" });
    expect(insertCalls(s)[0]!.headers.authorization).toBe("Bearer tokA");
    expect(s.calls.find((c) => c.url.includes("videos?part=status"))!.headers.authorization).toBe("Bearer tokB");
  });

  it("token_refresh_fails_before_read_back_still_uploaded", async () => {
    let n = 0;
    const store = { ...youtubeStore(db.pool, ring), accessToken: async () => (n++ === 0 ? { ok: true as const, accessToken: "tokA" } : { ok: false as const, reason: "unavailable" as const }) };
    const s = server({ throwOnChunk: 1, chunk: (k, range) => (k === 3 ? (() => { throw new TypeError("socket hang up"); })() : range.includes("8-9") ? reply({ id: "vid123" }) : reply("", 308, { range: `bytes=0-${/-(\d+)\//.exec(range)![1]}` })),
      status: (k) => (k === 29 ? has() : k === 58 ? has(3) : reply("boom", 503)) });
    expect(await uploader(s, { store }).upload(UPLOAD, progress().fn, new AbortController().signal, target())).toEqual({ kind: "uploaded", youtubeId: "vid123" });
  });

  it("file_changed_during_wait_fails_clean", async () => {
    let opens = 0;
    const stream = () => (opens++ === 0 ? Readable.from([BYTES]) : new Readable({ read() { this.destroy(new StoredFileError(FILE_CHANGED_MESSAGE)); } }));
    const s = server({ throwOnChunk: 2, status: () => has(3) });
    expect(await go(s, target({ stream }))).toMatchObject({ kind: "failed", reason: expect.stringMatching(/changed after it was approved; nothing was published/) });
    expect(await hasSecret(db.pool, sessionSecretName(UPLOAD))).toBe(false);
    expect(putCalls(s).every((c) => !c.headers["content-range"]!.endsWith("-9/10"))).toBe(true);
  });

  it("abort_during_wait_stops_at_once", async () => {
    const ac = new AbortController();
    const s = server({ throwOnChunk: 2, status: () => has(3) });
    const up = createYouTubeUploader({ store: youtubeStore(db.pool, ring), http: s.http, chunkBytes: 4, now: () => 0, sleep: async () => { ac.abort(); throw new Error("aborted"); } });
    await expect(up.upload(UPLOAD, progress().fn, ac.signal, target())).rejects.toThrow();
    expect(askCalls(s)).toHaveLength(0);
    expect(putCalls(s)).toHaveLength(2);
  });
});

describe("settle a lost last-piece answer by asking YouTube", () => {
  const has = (last?: number) => reply("", 308, last === undefined ? {} : { range: `bytes=0-${last}` });
  const finals = (s: Server) => putCalls(s).filter((c) => c.headers["content-range"]!.endsWith("-9/10"));

  it("last_piece_lost_answer_youtube_says_done", async () => {
    const s = server({ throwOnChunk: 3, status: () => reply({ id: "abc123" }, 200) });
    expect(await go(s, target())).toEqual({ kind: "uploaded", youtubeId: "abc123" });
    expect(finals(s)).toHaveLength(1);
  });

  it("last_piece_lost_answer_youtube_says_not_done_resends", async () => {
    let checks = 0;
    const s = server({ throwOnChunk: 3, status: () => has(7) });
    const t = { ...target(), preFinal: async () => (checks++, null) };
    expect(await go(s, t)).toEqual({ kind: "uploaded", youtubeId: "vid123" });
    expect(checks).toBe(2);
    expect(finals(s)).toHaveLength(2);
  });

  it("approval_changed_before_resend_of_last_piece", async () => {
    let checks = 0;
    const s = server({ throwOnChunk: 3, status: () => has(7) });
    const t = { ...target(), preFinal: async () => (checks++ === 0 ? null : "approval_changed") };
    await expect(go(s, t)).rejects.toThrow(/last piece/);
    expect(await hasSecret(db.pool, sessionSecretName(UPLOAD))).toBe(true);
    expect(finals(s)).toHaveLength(1);
  });

  it("superseded_before_resend_of_last_piece", async () => {
    const s = server({ throwOnChunk: 3, status: () => has(7) });
    let resumed = false;
    const fn = async (_n: number, note?: unknown) => {
      if (note && "sendingFrom" in (note as object)) return void (resumed = true);
      if (resumed) throw new Error("upload attempt superseded");
    };
    await expect(uploader(s).upload(UPLOAD, fn, new AbortController().signal, target())).rejects.toThrow(/superseded/);
    expect(finals(s)).toHaveLength(1);
  });

  it("last_piece_5xx_answer_asks_youtube", async () => {
    const s = server({ chunk: (n, range) => (range.includes("8-9") ? reply("boom", 503) : reply("", 308, { range: `bytes=0-${n * 4 - 1}` })), status: () => reply({ id: "abc123" }, 201) });
    expect(await go(s, target())).toEqual({ kind: "uploaded", youtubeId: "abc123" });
  });

  it("last_piece_unclear_after_30_minutes_keeps_session", async () => {
    const s = server({ throwOnChunk: 3 });
    await expect(go(s, target())).rejects.toThrow(/did not confirm/);
    expect(await hasSecret(db.pool, sessionSecretName(UPLOAD))).toBe(true);
  });

  it("file_changed_after_last_piece_went_out_is_unclear_not_failed", async () => {
    let opens = 0;
    const stream = () => (opens++ === 0 ? Readable.from([BYTES]) : new Readable({ read() { this.destroy(new StoredFileError(FILE_CHANGED_MESSAGE)); } }));
    const s = server({ throwOnChunk: 3, status: () => has(7) });
    await expect(go(s, target({ stream }))).rejects.toThrow(/last piece/);
    expect(await hasSecret(db.pool, sessionSecretName(UPLOAD))).toBe(true);
  });
});

describe("continue a saved session", () => {
  const has = (last?: number) => reply("", 308, last === undefined ? {} : { range: `bytes=0-${last}` });
  const save = (v = SESSION_URI) => db.pool.query("select 1").then(() => youtubeStore(db.pool, ring).putSecret(sessionSecretName(UPLOAD), v, { hint: false }));
  const quotaUnits = async () => Number((await db.ownerPool.query("select coalesce(sum(units), 0)::int n from quota_usage")).rows[0].n);

  it("saved_session_done_marks_uploaded_without_quota", async () => {
    await save();
    const s = server({ status: () => reply({ id: "abc123" }, 200) });
    const p = progress();
    expect(await go(s, { ...target(), mode: "continue" }, p)).toEqual({ kind: "uploaded", youtubeId: "abc123" });
    expect(insertCalls(s)).toHaveLength(0);
    expect(putCalls(s)).toHaveLength(0);
    expect(p.seen[0]).toBe(1);
    expect(await quotaUnits()).toBe(1); // only the read-back
    expect(await hasSecret(db.pool, sessionSecretName(UPLOAD))).toBe(false);
  });

  it("saved_session_partial_continues_from_next", async () => {
    await save();
    const s = server({ status: () => has(3) });
    const p = progress();
    expect(await go(s, { ...target(), mode: "continue" }, p)).toEqual({ kind: "uploaded", youtubeId: "vid123" });
    expect(insertCalls(s)).toHaveLength(0);
    expect(putCalls(s).map((c) => c.headers["content-range"])).toEqual(["bytes 4-7/10", "bytes 8-9/10"]);
    expect(p.notes[0]).toEqual({ sendingFrom: 4 });
    expect(await quotaUnits()).toBe(1);
  });

  it("saved_session_gone_starts_new_session_with_quota", async () => {
    await save();
    const s = server({ status: () => reply("", 404) });
    expect(await go(s, { ...target(), mode: "retry" })).toEqual({ kind: "uploaded", youtubeId: "vid123" });
    expect(insertCalls(s)).toHaveLength(1);
    expect(await quotaUnits()).toBe(1601);
  });

  it("continue_mode_gone_is_unclear_never_new_session", async () => {
    await save();
    const s = server({ status: () => reply("", 404) });
    const p = progress();
    await expect(go(s, { ...target(), mode: "continue" }, p)).rejects.toThrow(/no longer has this upload/);
    expect(insertCalls(s)).toHaveLength(0);
    expect(await quotaUnits()).toBe(0);
    expect(p.seen[0]).toBe(1);
  });

  it("saved_session_bad_prefix_ignored", async () => {
    await save("https://evil.example/upload?id=1");
    const s = server();
    expect(await go(s, { ...target(), mode: "retry" })).toEqual({ kind: "uploaded", youtubeId: "vid123" });
    expect(askCalls(s)).toHaveLength(0);
    expect(s.calls.some((c) => c.url.includes("evil.example"))).toBe(false);
    expect(insertCalls(s)).toHaveLength(1);
  });

  it("saved_session_unknown_until_budget_is_unclear_with_bytes_marker", async () => {
    await save();
    const s = server();
    const p = progress();
    await expect(go(s, { ...target(), mode: "continue" }, p)).rejects.toThrow(/did not confirm/);
    expect(p.seen[0]).toBe(1); // reported before the first question, so the job records Unclear
    expect(clock.now).toBe(1_800_000);
    expect(insertCalls(s)).toHaveLength(0);
  });
});

describe("review fixes (continue safety and the retry budget)", () => {
  const has = (last?: number) => reply("", 308, last === undefined ? {} : { range: `bytes=0-${last}` });
  const quotaUnits = async () => Number((await db.ownerPool.query("select coalesce(sum(units), 0)::int n from quota_usage")).rows[0].n);

  it("continue_without_a_readable_saved_session_is_unclear_never_new_session", async () => {
    const s = server(); // nothing saved in the vault
    const p = progress();
    await expect(go(s, { ...target(), mode: "continue" }, p)).rejects.toThrow(/saved YouTube upload/);
    expect(insertCalls(s)).toHaveLength(0);
    expect(await quotaUnits()).toBe(0);
    expect(p.seen[0]).toBe(1);
  });

  it("continue_with_a_vault_error_is_unclear_never_new_session", async () => {
    const store = { ...youtubeStore(db.pool, ring), getSecret: async () => { throw new Error("decrypt_failed"); } };
    const s = server();
    await expect(uploader(s, { store }).upload(UPLOAD, progress().fn, new AbortController().signal, { ...target(), mode: "continue" })).rejects.toThrow(/saved YouTube upload/);
    expect(insertCalls(s)).toHaveLength(0);
  });

  it("continue_with_a_bad_saved_address_is_unclear_never_new_session", async () => {
    await youtubeStore(db.pool, ring).putSecret(sessionSecretName(UPLOAD), "https://evil.example/upload?id=1", { hint: false });
    const s = server();
    await expect(go(s, { ...target(), mode: "continue" })).rejects.toThrow(/saved YouTube upload/);
    expect(insertCalls(s)).toHaveLength(0);
    expect(s.calls.some((c) => c.url.includes("evil.example"))).toBe(false);
  });

  it("continue_needs_no_sign_in_to_go_on", async () => {
    await youtubeStore(db.pool, ring).putSecret(sessionSecretName(UPLOAD), SESSION_URI, { hint: false });
    const store = { ...youtubeStore(db.pool, ring), accessToken: async () => ({ ok: false as const, reason: "needs_reconnect" as const }) };
    const s = server({ status: () => has(3) });
    const p = progress();
    expect(await uploader(s, { store }).upload(UPLOAD, p.fn, new AbortController().signal, { ...target(), mode: "continue" })).toEqual({ kind: "uploaded", youtubeId: "vid123" });
    expect(p.seen[0]).toBe(1);
    expect(insertCalls(s)).toHaveLength(0);
  });

  it("continue_never_returns_a_clear_failure_before_asking", async () => {
    await youtubeStore(db.pool, ring).putSecret(sessionSecretName(UPLOAD), SESSION_URI, { hint: false });
    const store = { ...youtubeStore(db.pool, ring), accessToken: async () => ({ ok: false as const, reason: "needs_reconnect" as const }) };
    const s = server(); // the question never gets an answer
    const p = progress();
    await expect(uploader(s, { store }).upload(UPLOAD, p.fn, new AbortController().signal, { ...target(), mode: "continue" })).rejects.toThrow(/did not confirm/);
    expect(p.seen[0]).toBe(1);
  });

  it("same_byte_answers_do_not_restart_the_30_minutes", async () => {
    const s = server({ chunk: (n) => (n === 1 ? reply("", 308, { range: "bytes=0-3" }) : reply("boom", 503)), status: () => has(3) });
    await expect(go(s, target())).rejects.toThrow(/did not confirm/);
    expect(clock.now).toBeGreaterThanOrEqual(1_800_000);
    expect(clock.now).toBeLessThan(1_900_000);
  });
});
