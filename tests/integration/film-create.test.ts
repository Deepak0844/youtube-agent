import { briefText } from "@/server/mango/prompts";
import { isWide } from "@/server/core/film-form";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseFilmForm, parseFilmRequest, type FilmRequest } from "@/server/core/film-form";
import { startFilm, type FilmChecks } from "@/server/db/film-create";
import { loadFilm } from "@/server/db/films";
import { saveFilm3dCheck } from "@/server/db/worker-film3d";
import { setSetting } from "@/server/db/settings";
import { randomBytes } from "node:crypto";
import { makeKeyring } from "@/server/core/vault-crypto";
import { putSecret } from "@/server/db/vault";
import { secretName } from "@/server/core/provider-keys";
import { withTestDb, type TestDb } from "../support/db";

// The New video form's side of a film: the only place a film is started. Starting one spends money, so everything that
// would make it fail is refused first, and one submit makes at most one film.

let db: TestDb;
beforeAll(async () => {
  db = await withTestDb();
}, 120_000);
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
  await setSetting(db.pool, "engine.enabled", true, { actor: "session" });
});

const OWNER = { kind: "session" as const, sessionId: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e93" };
const request = (over: Partial<FilmRequest> = {}): FilmRequest => ({ topic: "How a microwave heats food", size: "1080x1920", seconds: [30, 60], lang: "en", channelId: null, requestId: crypto.randomUUID(), ...over });
const queue = () => {
  const calls: string[] = [];
  return { calls, enqueue: async (id: string) => (calls.push(id), `job.${id}`) };
};
const ready: FilmChecks = { voiceProblem: async () => null };
const claudeSaid = (result: string) => db.ownerPool.query("insert into claude_code_status (id, result, result_at) values (true, $1, now()) on conflict (id) do update set result = excluded.result, result_at = excluded.result_at", [result]);
const counts = async () => ({
  videos: (await db.pool.query("select count(*)::int as n from videos")).rows[0].n as number,
  films: (await db.pool.query("select count(*)::int as n from films")).rows[0].n as number,
});
const none = { videos: 0, films: 0 };

describe("a 3D film from the form", () => {
  const three = (over: Partial<FilmRequest> = {}) => request({ style: "blender-3d", ...over });

  it("is made with the test-picture stop when the worker says the Mac can draw", async () => {
    await saveFilm3dCheck(db.pool, null);
    const r = await startFilm(db.pool, queue(), OWNER, three(), ready);
    if (!r.ok) throw new Error(r.message);
    const film = (await loadFilm(db.pool, r.videoId))!;
    expect(film.brief.style).toBe("blender-3d");
    expect(film.state.reviewFrames).toBe(true);
  });

  it("is refused before anything is made when the Mac cannot draw, with the reason", async () => {
    const why = "3D films need the Mac render helper with Blender: the render helper does not answer.";
    await saveFilm3dCheck(db.pool, why);
    expect(await startFilm(db.pool, queue(), OWNER, three(), ready)).toEqual({ ok: false, message: why });
    expect(await counts()).toEqual(none);
  });

  it("is refused when the worker has not checked lately, or never", async () => {
    await db.ownerPool.query("delete from worker_film3d");
    expect(await startFilm(db.pool, queue(), OWNER, three(), ready)).toMatchObject({ ok: false, message: expect.stringContaining("has not checked") });
    await saveFilm3dCheck(db.pool, null);
    await db.ownerPool.query("update worker_film3d set at = now() - interval '5 minutes'");
    expect(await startFilm(db.pool, queue(), OWNER, three(), ready)).toMatchObject({ ok: false });
    expect(await counts()).toEqual(none);
  });

  it("is tall only", async () => {
    await saveFilm3dCheck(db.pool, null);
    expect(await startFilm(db.pool, queue(), OWNER, three({ size: "1920x1080" }), ready)).toEqual({ ok: false, message: "A 3D film is tall only." });
    expect(await counts()).toEqual(none);
  });
});

describe("a browser cartoon film from the form", () => {
  const cartoon = (over: Partial<FilmRequest> = {}) => request({ style: "cartoon-world", ...over });

  it("is made without asking whether Blender can draw, and stops at test pictures only when the box is ticked", async () => {
    await saveFilm3dCheck(db.pool, "3D films need the Mac render helper with Blender: the render helper does not answer.");
    for (const [checkPictures, stop] of [[undefined, false], [true, true]] as const) {
      const r = await startFilm(db.pool, queue(), OWNER, cartoon({ checkPictures }), ready);
      if (!r.ok) throw new Error(r.message);
      expect((await loadFilm(db.pool, r.videoId))!.state.reviewFrames).toBe(stop);
    }
  });

  it("is tall only", async () => {
    expect(await startFilm(db.pool, queue(), OWNER, cartoon({ size: "1920x1080" }), ready)).toEqual({ ok: false, message: "A 3D film is tall only." });
    expect(await counts()).toEqual(none);
  });

  it("refuses a used form sent again with the box changed", async () => {
    const asked = cartoon();
    const first = await startFilm(db.pool, queue(), OWNER, asked, ready);
    expect(first.ok).toBe(true);
    expect(await startFilm(db.pool, queue(), OWNER, asked, ready)).toEqual(first);
    expect(await startFilm(db.pool, queue(), OWNER, { ...asked, checkPictures: true }, ready)).toMatchObject({ ok: false, message: expect.stringContaining("already used") });
    expect((await counts()).films).toBe(1);
  });
});

describe("startFilm", () => {
  it("makes one video and one film with the current limit, and queues the research step", async () => {
    await setSetting(db.pool, "film.stop_inr", 450, { actor: "session" });
    const q = queue();
    const r = await startFilm(db.pool, q, OWNER, request({ notes: "keep it calm" }), ready);
    if (!r.ok) throw new Error(r.message);
    expect(await counts()).toEqual({ videos: 1, films: 1 });
    expect(await loadFilm(db.pool, r.videoId)).toMatchObject({ limitInr: 450, brief: { topic: "How a microwave heats food", size: "1080x1920", seconds: [30, 60], lang: "en", notes: "keep it calm" } });
    expect((await db.pool.query("select format, kind, language, notes from videos")).rows).toEqual([{ format: "short", kind: "mango", language: "en", notes: "keep it calm" }]);
    expect((await db.pool.query("select name from stage_runs")).rows).toEqual([{ name: "draft" }]);
    expect(q.calls).toHaveLength(1);
    expect((await db.pool.query("select count(*)::int as n from audit_log where event = 'video.created'")).rows[0].n).toBe(1);
  });

  it("keeps the chosen style, and the same request id with another style is refused", async () => {
    const asked = request({ style: "whiteboard" });
    const r = await startFilm(db.pool, queue(), OWNER, asked, ready);
    if (!r.ok) throw new Error(r.message);
    expect((await loadFilm(db.pool, r.videoId))!.brief.style).toBe("whiteboard");
    expect(await startFilm(db.pool, queue(), OWNER, asked, ready)).toEqual(r);
    expect(await startFilm(db.pool, queue(), OWNER, { ...asked, style: "iso-infographic" }, ready)).toMatchObject({ ok: false, message: expect.stringContaining("already used") });
  });

  it("a film made before styles counts as isometric when its form is sent again", async () => {
    const asked = request();
    const r = await startFilm(db.pool, queue(), OWNER, asked, ready);
    expect(await startFilm(db.pool, queue(), OWNER, { ...asked, style: "iso-infographic" }, ready)).toEqual(r);
  });

  it("keeps the chosen voice pace, and the same request id with another pace is refused", async () => {
    const asked = request({ slowerPct: 15 });
    const r = await startFilm(db.pool, queue(), OWNER, asked, ready);
    if (!r.ok) throw new Error(r.message);
    expect((await loadFilm(db.pool, r.videoId))!.brief.slowerPct).toBe(15);
    expect(await startFilm(db.pool, queue(), OWNER, asked, ready)).toEqual(r);
    expect(await startFilm(db.pool, queue(), OWNER, { ...asked, slowerPct: 20 }, ready)).toMatchObject({ ok: false, message: expect.stringContaining("already used") });
  });
  it("keeps the chosen voice profile, refuses one VoiceStudio does not have, and the same request id with another voice is refused", async () => {
    const checks: FilmChecks = { voiceProblem: async () => null, voiceChoiceProblem: async (name) => (name === "Pallavi" || name === "Kathija" ? null : "That voice is not in VoiceStudio. Reload the page and pick one from the list.") };
    const asked = request({ voice: "Pallavi" });
    const r = await startFilm(db.pool, queue(), OWNER, asked, checks);
    if (!r.ok) throw new Error(r.message);
    expect((await loadFilm(db.pool, r.videoId))!.brief.voice).toBe("Pallavi");
    expect(await startFilm(db.pool, queue(), OWNER, asked, checks)).toEqual(r);
    expect(await startFilm(db.pool, queue(), OWNER, { ...asked, voice: "Kathija" }, checks)).toMatchObject({ ok: false, message: expect.stringContaining("already used") });
    expect(await startFilm(db.pool, queue(), OWNER, request({ voice: "Nobody" }), checks)).toEqual({ ok: false, message: "That voice is not in VoiceStudio. Reload the page and pick one from the list." });
    expect((await db.pool.query("select count(*)::int n from films")).rows[0].n).toBe(1);
  });
  it("keeps the ladder shape and hook, and the same request id with another hook is refused", async () => {
    const hook = { text: "If you lock a door with a stick, you have a lock.", formula: "invention-ladder" };
    const asked = request({ shape: "ladder", niche: "objects", hook });
    const r = await startFilm(db.pool, queue(), OWNER, asked, ready);
    if (!r.ok) throw new Error(r.message);
    expect((await loadFilm(db.pool, r.videoId))!.brief).toMatchObject({ shape: "ladder", niche: "objects", hook });
    expect(await startFilm(db.pool, queue(), OWNER, asked, ready)).toEqual(r);
    expect(await startFilm(db.pool, queue(), OWNER, { ...asked, hook: { ...hook, text: "If you wedge a door shut, you have a lock." } }, ready)).toMatchObject({ ok: false, message: expect.stringContaining("already used") });
    expect(await startFilm(db.pool, queue(), OWNER, { ...asked, hook: { ...hook, formula: "the-question" } }, ready)).toMatchObject({ ok: false, message: expect.stringContaining("already used") });
  });

  it("a style that is not in the list starts nothing", async () => {
    expect(await startFilm(db.pool, queue(), OWNER, request({ style: "claymation" as never }), ready)).toMatchObject({ ok: false, message: "Pick a style from the list." });
    expect(await counts()).toEqual(none);
  });

  it("a wide film is a long video", async () => {
    const r = await startFilm(db.pool, queue(), OWNER, request({ size: "1920x1080" }), ready);
    expect(r.ok).toBe(true);
    expect((await db.pool.query("select format from videos")).rows).toEqual([{ format: "long" }]);
  });

  it("one request id makes one film, even when both submits arrive at once", async () => {
    const q = queue();
    const one = request();
    const both = await Promise.all([startFilm(db.pool, q, OWNER, one, ready), startFilm(db.pool, q, OWNER, one, ready)]);
    const third = await startFilm(db.pool, q, OWNER, one, ready);
    const ids = [...both, third].map((r) => (r.ok ? r.videoId : r.message));
    expect(new Set(ids).size).toBe(1);
    expect(await counts()).toEqual({ videos: 1, films: 1 });
    expect((await db.pool.query("select count(*)::int as n from stage_runs")).rows[0].n).toBe(1);
  });

  // The browser's Back button can bring a used form back, still carrying its old id.
  it("a used form with something else typed is refused, not silently turned into the earlier film", async () => {
    const one = request({ notes: "calm" });
    expect((await startFilm(db.pool, queue(), OWNER, one, ready)).ok).toBe(true);
    for (const changed of [{ topic: "How a fridge cools" }, { size: "1920x1080" as const }, { seconds: [60, 90] as [number, number] }, { lang: "ta" as const }, { notes: "loud" }]) {
      const r = await startFilm(db.pool, queue(), OWNER, { ...one, ...changed }, ready);
      expect(r, JSON.stringify(changed)).toMatchObject({ ok: false, message: expect.stringMatching(/already used.*Reload/) });
    }
    expect(await counts()).toEqual({ videos: 1, films: 1 });
  });

  it.each([
    ["the engine is switched off", async () => setSetting(db.pool, "engine.enabled", false, { actor: "session" }), ready, /switched off/],
    ["Claude is not signed in", async () => claudeSaid("not_logged_in"), ready, /not signed in/i],
    ["Claude Code is not installed", async () => claudeSaid("not_found"), ready, /not installed/i],
    ["no voice is chosen", async () => undefined, { voiceProblem: async (): Promise<string | null> => "Pick a voice provider in Settings → Providers (no voice is chosen for this kind of video)." } as FilmChecks, /Pick a voice/],
  ])("refuses when %s, and creates nothing", async (_name, arrange, checks, why) => {
    await arrange();
    const q = queue();
    const r = await startFilm(db.pool, q, OWNER, request(), checks);
    expect(r).toMatchObject({ ok: false, message: expect.stringMatching(why) });
    expect(await counts()).toEqual(none);
    expect(q.calls).toEqual([]);
  });

  // Run with the app's own checks: a stand-in here once hid that the real one refused every local voice.
  it.each(["voicestudio", "local_openai"])("the real voice check lets a film start with the %s voice, and reserves nothing", async (provider) => {
    await db.ownerPool.query(`insert into media_providers (id, kind, label, enabled, price) values ($1, 'voice', $1, true, '{"unit":"free","microUsd":0}') on conflict (id) do update set enabled = true, price = excluded.price`, [provider]);
    await db.ownerPool.query("insert into media_routes (kind, scope, provider, voice) values ('voice', 'default', $1, 'v1') on conflict (kind, scope) do update set provider = $1, voice = 'v1'", [provider]);
    await setSetting(db.pool, provider === "voicestudio" ? "voice.voicestudio_url" : "voice.local_url", "http://127.0.0.1:3900", { actor: "session" });
    const made = await startFilm(db.pool, queue(), OWNER, request());
    expect(made.ok ? "started" : made.message).toBe("started");
    expect(await counts()).toEqual({ videos: 1, films: 1 });
    expect((await db.pool.query("select count(*)::int as n from spend_intents")).rows[0].n).toBe(0);
  });

  it("the real voice check refuses when no voice is routed", async () => {
    const r = await startFilm(db.pool, queue(), OWNER, request());
    expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/Pick a voice/) });
    expect(await counts()).toEqual(none);
  });

  it("refuses anyone but the signed-in owner, an unknown channel, and a request that did not come from the form", async () => {
    for (const who of [null, { kind: "token", sessionId: OWNER.sessionId }, { kind: "system" }]) {
      expect((await startFilm(db.pool, queue(), who as never, request(), ready)).ok).toBe(false);
    }
    expect(await startFilm(db.pool, queue(), OWNER, request({ channelId: "UCnotconnected" }), ready)).toMatchObject({ ok: false, message: "That channel is not connected." });
    expect((await startFilm(db.pool, queue(), OWNER, request({ seconds: [90, 180] as never }), ready)).ok).toBe(false);
    expect(await counts()).toEqual(none);
  });
});

describe("720p sizes", () => {
  const ask = (size: string, style?: string) => parseFilmRequest({ topic: "t", size, seconds: [30, 60], lang: "en", channelId: null, requestId: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91", style });
  it("takes tall and wide 720p, and tells the director to scale pixel sizes", () => {
    for (const size of ["720x1280", "1280x720"]) expect(ask(size)).toMatchObject({ ok: true, value: { size } });
    expect(briefText({ topic: "t", size: "720x1280", seconds: [30, 60], lang: "en" })).toMatch(/two thirds/);
    expect(briefText({ topic: "t", size: "1080x1920", seconds: [30, 60], lang: "en" })).not.toMatch(/two thirds/);
    expect(isWide("1280x720")).toBe(true);
    expect(isWide("720x1280")).toBe(false);
  });
  it("keeps 3D films tall", () => {
    expect(ask("720x1280", "blender-3d")).toMatchObject({ ok: true });
    expect(ask("1280x720", "blender-3d")).toMatchObject({ ok: false });
  });
});

describe("parseFilmForm", () => {
  const form = (over: Record<string, string> = {}) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ topic: " How a microwave heats food ", size: "1080x1920", length: "30-60", lang: "en", channel: "", notes: "", requestId: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91", ...over })) f.set(k, v);
    return parseFilmForm(f);
  };
  it("reads the form", () => {
    expect(form()).toEqual({ ok: true, value: { topic: "How a microwave heats food", size: "1080x1920", seconds: [30, 60], lang: "en", channelId: null, requestId: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91" } });
    expect(form({ length: "60-90", lang: "ta", channel: "UC1", notes: " calm ", size: "1920x1080" })).toMatchObject({ ok: true, value: { seconds: [60, 90], lang: "ta", channelId: "UC1", notes: "calm" } });
  });
  it("reads the voice pace; normal is saved as no choice", () => {
    expect(form({ pace: "15" })).toMatchObject({ ok: true, value: { slowerPct: 15 } });
    const normal = form({ pace: "" });
    expect(normal.ok && normal.value.slowerPct).toBeUndefined();
    expect(normal.ok).toBe(true);
  });
  it.each([
    [{ pace: "50" }, /voice pace/i], [{ pace: "fast" }, /voice pace/i],
    [{ topic: "  " }, /topic/i], [{ topic: "x".repeat(301) }, /300/], [{ size: "640x360" }, /shape/i], [{ length: "90-180" }, /length/i],
    [{ lang: "hi" }, /English or Tamil/], [{ notes: "x".repeat(4001) }, /4000/], [{ requestId: "1" }, /reload/i],
  ])("refuses %o", (over, why) => {
    expect(form(over)).toMatchObject({ ok: false, message: expect.stringMatching(why) });
  });
});

describe("a film that also asks for another language", () => {
  const withTamil = (over: Partial<FilmRequest> = {}) => request({ style: "cartoon-world", size: "720x1280", also: [{ lang: "ta", channelId: null }], ...over });

  it("keeps the voice chosen for the other language", async () => {
    const r = await startFilm(db.pool, queue(), OWNER, withTamil({ voice: "Arjun", also: [{ lang: "ta", channelId: null, voice: "Mahesh" }] }), ready);
    if (!r.ok) throw new Error(r.message);
    expect((await loadFilm(db.pool, r.videoId))!.also).toEqual([{ lang: "ta", channelId: null, voice: "Mahesh" }]);
  });

  it("keeps the other language on the film row and not in the brief", async () => {
    const r = await startFilm(db.pool, queue(), OWNER, withTamil(), ready);
    if (!r.ok) throw new Error(r.message);
    const film = (await loadFilm(db.pool, r.videoId))!;
    expect(film.also).toEqual([{ lang: "ta", channelId: null }]);
    expect(film.brief).not.toHaveProperty("also");
    expect(film.sourceVideoId).toBeNull();
  });

  it("checks the voice of the other language before anything is made", async () => {
    const asked: Array<[string, string]> = [];
    const checks: FilmChecks = { voiceProblem: async (lang, format) => (asked.push([lang, format]), lang === "ta" ? "No Tamil voice is routed." : null) };
    expect(await startFilm(db.pool, queue(), OWNER, withTamil(), checks)).toEqual({ ok: false, message: "No Tamil voice is routed." });
    expect(asked).toEqual([["en", "short"], ["ta", "short"]]);
    expect(await counts()).toEqual(none);
  });

  it("saves a channel that is not connected as no channel, not as an error", async () => {
    const r = await startFilm(db.pool, queue(), OWNER, withTamil({ also: [{ lang: "ta", channelId: "UCnotconnected" }] }), ready);
    if (!r.ok) throw new Error(r.message);
    expect((await loadFilm(db.pool, r.videoId))!.also).toEqual([{ lang: "ta", channelId: null }]);
  });

  it("one request id makes one film, and the same id with another extra language is refused", async () => {
    const asked = withTamil();
    const first = await startFilm(db.pool, queue(), OWNER, asked, ready);
    expect(first.ok).toBe(true);
    expect(await startFilm(db.pool, queue(), OWNER, asked, ready)).toEqual(first);
    expect(await startFilm(db.pool, queue(), OWNER, { ...asked, also: undefined }, ready)).toMatchObject({ ok: false, message: expect.stringContaining("already used") });
    expect((await counts()).films).toBe(1);
  });
});

// SAFETY: a films row is what lets the worker spend on a film, so only the New video form's code may make one.
describe("who can make a film row", () => {
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(path.join(d, n)).isDirectory() ? walk(path.join(d, n)) : [path.join(d, n)]));
  const sources = (dir: string, what: RegExp) => walk(dir).filter((f) => /\.(ts|tsx)$/.test(f) && what.test(readFileSync(f, "utf8"))).sort();
  it("is only the film form's database code", () => {
    expect(sources("src", /\bcreateFilm\b|insert into films\b/i)).toEqual(["src/server/db/film-create.ts", "src/server/db/films.ts"]);
    expect(sources("src", /\bstartFilm\b/)).toEqual(["src/app/(app)/videos/new/actions.ts", "src/server/db/film-create.ts"]);
  });
});

describe("a stop-motion film from the form", () => {
  const clay = (over: Partial<FilmRequest> = {}) => request({ style: "clay", pictureBudgetInr: 600, ...over });
  // the test database is emptied between tests: the row is put back from the migration's own text
  const row = readFileSync("src/server/db/migrations/0131_stop_motion_pictures.sql", "utf8").match(/insert into media_providers[\s\S]*?;/)![0];
  const seed = async (enabled: boolean) => {
    await db.ownerPool.query(row);
    if (enabled) await db.ownerPool.query("update media_providers set enabled = true where id = 'openai_puppet'");
  };

  it("the picture maker's row is off, an image row with a per-picture ceiling", async () => {
    await seed(false);
    const { rows } = await db.pool.query("select kind, enabled, price from media_providers where id = 'openai_puppet'");
    expect(rows[0]).toMatchObject({ kind: "image", enabled: false, price: { unit: "per_image", microUsd: 250000 } });
  });
  it("is refused before anything is made while the picture maker is off, then while the key is missing", async () => {
    await seed(false);
    const off = await startFilm(db.pool, queue(), OWNER, clay(), ready);
    expect(off).toMatchObject({ ok: false, message: expect.stringMatching(/off or have no price/) });
    await seed(true);
    expect(await startFilm(db.pool, queue(), OWNER, clay(), ready)).toMatchObject({ ok: false, message: expect.stringMatching(/OpenAI key/) });
    expect(await counts()).toEqual(none);
  });
  it("is made, with its picture budget in the brief, once the maker is on and the key is saved", async () => {
    await seed(true);
    await putSecret(db.pool, makeKeyring(randomBytes(32).toString("base64")), secretName("openai"), "sk-test", { hint: false });
    const r = await startFilm(db.pool, queue(), OWNER, clay({ pictureBudgetInr: 450 }), ready);
    if (!r.ok) throw new Error(r.message);
    expect((await loadFilm(db.pool, r.videoId))!.brief).toMatchObject({ style: "clay", pictureBudgetInr: 450 });
  });
});
