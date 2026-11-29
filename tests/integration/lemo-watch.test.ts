import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LEMO_DEFAULTS } from "@/server/core/lemo";
import { createLemoVideo } from "@/server/db/lemo-films";
import { watchLemoFilms } from "@/server/db/lemo-watch";
import { requestLemoImport } from "@/server/db/lemo-requests";
import { approveYouBuild } from "@/server/db/you-build";
import type { LemoHelper, SessionState } from "@/server/providers/lemo-helper";
import type { TransitionInput } from "@/server/db/notify";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
let films: string;
beforeAll(async () => {
  db = await withTestDb();
  films = realpathSync(mkdtempSync(path.join(tmpdir(), "lemo-watch-")));
  process.env.LEMO_FILMS_ROOT = films;
  mkdirSync(path.join(films, ".lemo-opuscar", "styles", "whiteboard"), { recursive: true });
  writeFileSync(path.join(films, ".lemo-opuscar", "styles", "whiteboard", "style.json"), JSON.stringify({ slug: "whiteboard", en: "Whiteboard" }));
});
afterAll(async () => {
  rmSync(films, { recursive: true, force: true });
  await db?.stop();
});
beforeEach(() => db.reset());

const NOW = Date.parse("2026-11-28T12:00:00Z");
const calls: string[] = [];
const sent: TransitionInput[] = [];
const queue = { enqueue: async (id: string) => id };

function helperWith(states: Record<string, Partial<SessionState> | null>, running: string | null = null): LemoHelper {
  return {
    state: async (id: string) => (states[id] === null ? null : { status: "none", costUsd: 0, sessionId: null, ...states[id] }),
    health: async () => ({ running }),
    start: async (r: { filmId: string; resume: boolean }) => (running ? { ok: false, busyWith: running, message: "busy" } : (calls.push(`start ${r.filmId} ${r.resume}`), (running = r.filmId), { ok: true })),
    stop: async (id: string) => (calls.push(`stop ${id}`), { ok: true }),
  } as unknown as LemoHelper;
}
const watch = (helper: LemoHelper) => {
  calls.length = 0;
  sent.length = 0;
  return watchLemoFilms(db.pool, { helper, queue, appUrl: "http://app", now: () => NOW, send: async (e) => void sent.push(e) });
};
const film = (handsOff = true) => createLemoVideo(db.pool, { topic: "t", notes: null, channelId: null, handsOff, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "v" } });
const activity = (state: "starting" | "working" | "waiting" | "choosing", quietS: number, over: object = {}) => ({ status: "running" as const, sessionId: "s", startedAt: NOW - 3_600_000, activity: { state, quietS, step: "", lastText: "Which one?", lastId: "m1", ...over } });
const finish = (id: string, agoS: number) => {
  const dir = path.join(films, id, "out");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "final.mp4"), "film");
  utimesSync(path.join(dir, "final.mp4"), new Date(NOW - agoS * 1000), new Date(NOW - agoS * 1000));
};
const imports = async () => (await db.pool.query("select 1 from stage_runs where name = 'lemo_import'")).rowCount;

describe("watching lemo films", () => {
  it("says why a waiting film cannot start, but not when the Mac is only busy", async () => {
    const id = await film();
    const refusing = (r: object): LemoHelper => ({ ...helperWith({}), start: async () => r }) as unknown as LemoHelper;
    await watch(refusing({ ok: false, message: "The Mac helper refused that (bad_request)." }));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ event: "lemo_needs_you", videoId: id, detail: "A lemo film could not start: The Mac helper refused that (bad_request)." });
    const key = sent[0]!.transitionId;
    await watch(refusing({ ok: false, message: "The Mac helper refused that (bad_request)." }));
    expect(sent[0]!.transitionId).toBe(key); // the same reason keeps the same key, so it is delivered once
    await watch(refusing({ ok: false, busyWith: "other", message: "Another lemo film is running." }));
    expect(sent).toEqual([]);
  });

  it("says why a session with no price was stopped, naming the model, and does not call it the rupee limit", async () => {
    const id = await film();
    await watch(helperWith({ [id]: { status: "unpriced", sessionId: "s9", costUsd: null, unknownModel: "claude-new-9" } }));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ event: "lemo_needs_you", videoId: id });
    expect(sent[0]!.detail).toBe("A lemo film was stopped: the app has no price for claude-new-9, so its rupee limit could not be checked.");
    expect(calls).toEqual([]);
  });

  it("starts the oldest hands-off film when the Mac is free, one at a time, and leaves older films alone", async () => {
    await film(false);
    const a = await film();
    await film();
    await watch(helperWith({}));
    expect(calls).toEqual([`start ${a} false`]);
    await watch(helperWith({}, "someone-else"));
    expect(calls).toEqual([]);
  });

  it("brings a finished film in once lemo has been quiet, then ends the session", async () => {
    const id = await film();
    finish(id, 300);
    await watch(helperWith({ [id]: activity("waiting", 200) }, id));
    expect(await imports()).toBe(1);
    expect(calls).toEqual([`stop ${id}`]);
    expect(sent).toEqual([]);
  });

  it("does not bring in a film that is fresh, busy, or older than this run of the session", async () => {
    const fresh = await film();
    finish(fresh, 10);
    await watch(helperWith({ [fresh]: activity("waiting", 200) }, fresh));
    finish(fresh, 300);
    await watch(helperWith({ [fresh]: activity("working", 5) }, fresh));
    finish(fresh, 7200); // made before this session started: the owner resumed it to ask for changes
    await watch(helperWith({ [fresh]: activity("waiting", 200) }, fresh));
    expect(await imports()).toBe(0);
    expect(calls).toEqual([]);
  });

  it("tells the owner once when lemo needs them", async () => {
    const id = await film();
    for (const state of [activity("waiting", 130), activity("choosing", 1), activity("starting", 100), activity("working", 400)]) {
      await watch(helperWith({ [id]: state }, id));
      expect(sent, state.activity.state).toHaveLength(1);
      expect(sent[0]).toMatchObject({ event: "lemo_needs_you", videoId: id, to: "lemo_waiting", transitionId: `lemo.${id}.m1` });
    }
    await watch(helperWith({ [id]: activity("working", 200) }, id)); // a long render is not a reason
    expect(sent).toEqual([]);
  });

  const youBuild = () => createLemoVideo(db.pool, { topic: "t", notes: null, channelId: null, handsOff: true, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "v", videoType: "you_build", length: "70" } });
  const save = (id: string, name: string, body: string) => {
    mkdirSync(path.join(films, id, "youbuild"), { recursive: true });
    writeFileSync(path.join(films, id, "youbuild", name), body);
    return createHash("sha256").update(body).digest("hex");
  };
  const SCRIPT = JSON.stringify({ lines: [{ id: "l01", text: "x" }], sources: [{ claim: "c", confidence: "good", url: "https://example.org" }], invented: [] });

  it("You build: says which thing is waiting for the owner's OK, again for a new version", async () => {
    const id = await youBuild();
    const sha = save(id, "script.json", SCRIPT);
    await watch(helperWith({ [id]: activity("waiting", 200) }, id));
    expect(sent[0]).toMatchObject({ event: "lemo_needs_you", detail: "Script ready for your OK.", transitionId: `lemo.${id}.script.${sha}` });
    await approveYouBuild(db.pool, id, "script", sha);
    const pic = save(id, "still.png", "picture");
    await watch(helperWith({ [id]: activity("waiting", 200) }, id));
    expect(sent[0]).toMatchObject({ detail: "Picture ready for your OK.", transitionId: `lemo.${id}.still.${pic}` });
  });

  it("You build: a finished film without both approvals is not brought in, and neither is the button", async () => {
    const id = await youBuild();
    finish(id, 300);
    await watch(helperWith({ [id]: activity("waiting", 200) }, id));
    expect(await imports()).toBe(0);
    expect(calls).toEqual([]); // the session is not stopped
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ detail: "The film is finished but not approved. Open the Session tab.", transitionId: `lemo.${id}.unapproved.s` });
    expect(await requestLemoImport(db.pool, queue, id)).toEqual({ ok: false, message: "Approve the script and the picture in the app first." });
    await approveYouBuild(db.pool, id, "script", save(id, "script.json", SCRIPT));
    expect((await requestLemoImport(db.pool, queue, id)).ok).toBe(false);
    await approveYouBuild(db.pool, id, "still", save(id, "still.png", "picture"));
    await watch(helperWith({ [id]: activity("waiting", 200) }, id));
    expect(await imports()).toBe(1);
    expect(calls).toEqual([`stop ${id}`]);
  });

  it("does not call a long voice run stuck", async () => {
    const id = await film();
    await db.pool.query("insert into stage_runs (id, video_id, name, status, input_hash) values (gen_random_uuid(), $1, 'lemo_voice', 'running', 'h')", [id]);
    await watch(helperWith({ [id]: activity("working", 400) }, id));
    expect(sent).toEqual([]);
  });

  it("does nothing when the helper cannot be reached", async () => {
    const id = await film();
    await watch(helperWith({ [id]: null }));
    expect([calls, sent]).toEqual([[], []]);
  });
});
