import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { LEMO_DEFAULTS, type LemoChoices } from "@/server/core/lemo";
import { addAudioItem } from "@/server/db/audio-library";
import { approvalState, approveGate, liveGateHash } from "@/server/db/approvals";
import { IMPLEMENTED_GATES } from "@/server/core/approvals";
import type { GateId } from "@/server/core/gates";
import { createLemoVideo, getLemoFilm } from "@/server/db/lemo-films";
import { requestLemoImport, spokenLines } from "@/server/db/lemo-requests";
import { loadQueue } from "@/server/db/queue-data";
import { advanceVideo, forceRerunStage, readNextAction, type PipelineReaders } from "@/server/db/pipeline";
import { claimStage } from "@/server/db/stages";
import { approvedScript } from "@/server/db/stage-content";
import { latestContent } from "@/server/db/videos";
import { createPgPaidCallPorts } from "@/server/db/paid-call-adapter";
import { createStageContext } from "@/server/core/stage-handler";
import { runChild } from "@/server/render/child";
import { withAttempt } from "@/worker/stages/attempt";
import type { StageDeps } from "@/worker/stages/deps";
import { lemoImportAttempt, NO_FILM } from "@/worker/stages/lemo-import";
import { qaAttempt } from "@/worker/stages/qa";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
let root: string;
let films: string;
let work: string;
const config = buildEngineConfig(new Map());
const SESSION = { kind: "session", sessionId: "11111111-1111-4111-8111-111111111111" } as const;
const queue = { enqueue: async (id: string) => id };
// The real readers also want a signed-in session row behind each approval; that rule has its own tests, so here only the content hashes count.
const approvalReaders: PipelineReaders = {
  async approvedGates(_c, videoId) {
    const out = new Set<GateId>();
    for (const g of IMPLEMENTED_GATES) if ((await approvalState(db.pool, videoId, g)).approved) out.add(g);
    return out;
  },
  feedback: async () => null,
};

// A tiny real film at the Short's size: 6 s, 24 fps, with a tone.
const makeFilm = (file: string, hz: number) =>
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1080x1920:rate=24:duration=6", "-f", "lavfi", "-i", `sine=frequency=${hz}:duration=6`, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", file]);

beforeAll(async () => {
  db = await withTestDb();
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "lemo-import-")));
  films = realpathSync(mkdtempSync(path.join(tmpdir(), "lemo-films-")));
  work = realpathSync(mkdtempSync(path.join(tmpdir(), "lemo-work-")));
  process.env.LEMO_FILMS_ROOT = films;
  makeFilm(path.join(work, "one.mp4"), 440);
  makeFilm(path.join(work, "two.mp4"), 660);
});
afterAll(async () => {
  for (const d of [root, films, work]) rmSync(d, { recursive: true, force: true });
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
  await db.pool.query("insert into budgets (scope, cap_micro_usd) values ('video:lemo', 5000000), ('day', 15000000), ('month', 100000000)");
});

const deps = (): StageDeps => ({ db: db.pool, root, mix: { runChild: (s) => runChild(s, {}), audioRoot: path.join(root, "audio") } } as StageDeps);

async function film(over: Partial<LemoChoices> = {}) {
  const id = await createLemoVideo(db.pool, { topic: "How a fridge works. More words", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "v", ...over } });
  mkdirSync(path.join(films, id, "out"), { recursive: true });
  return id;
}
const put = (id: string, name: string) => writeFileSync(path.join(films, id, "out", "final.mp4"), readFileSync(path.join(work, name)));

/** Runs one queued stage the way the worker does; returns the run's outcome. */
async function work1(id: string, stageRunId: string, name: "lemo_import" | "qa") {
  const { input_hash } = (await db.pool.query<{ input_hash: string }>("select input_hash from stage_runs where id = $1", [stageRunId])).rows[0]!;
  const claim = (await claimStage(db.pool, { id: stageRunId, inputHash: input_hash, workerId: "t", ttlMs: 600_000 }))!;
  const ctx = createStageContext({ stage: { id: stageRunId, videoId: id, name, inputHash: input_hash }, claim, config, signal: new AbortController().signal, paid: createPgPaidCallPorts(db.pool) }).ctx;
  const handler = withAttempt({ db: db.pool, root }, name === "qa" ? qaAttempt(deps()) : lemoImportAttempt(deps()));
  const result = await handler(ctx);
  await db.pool.query("update stage_runs set status = 'succeeded', result = $2 where id = $1", [stageRunId, JSON.stringify(result)]);
}
async function bringIn(id: string) {
  const asked = await requestLemoImport(db.pool, queue, id);
  if (!asked.ok) throw new Error(asked.message);
  await work1(id, asked.stageRunId, "lemo_import");
}
const next = (id: string) => readNextAction(db.pool, id, approvalReaders);
async function approve(id: string, gate: "script" | "video") {
  const r = await approveGate(db.pool, { videoId: id, gate, actor: SESSION, seenHash: (await liveGateHash(db.pool, id, gate))!.hash });
  expect(r.ok ? "" : r.reason).toBe("");
}

describe("the lines the narration approval shows", () => {
  let n = 0;
  const ran = (id: string, out: string, lines: Array<{ id: string; text: string; say?: string }>) =>
    db.pool.query("insert into stage_runs (id, video_id, name, status, input_hash, result, created_at) values (gen_random_uuid(), $1, 'lemo_voice', 'succeeded', $2, $3, now() + make_interval(secs => $4))",
      [id, `h${++n}`, JSON.stringify({ out, lines: lines.map((l) => ({ ...l, seconds: 1 })) }), n]);
  const told = async (id: string) => (await spokenLines(db.pool, id)).map((l) => [l.id, l.text, l.say]);

  const five = ["a", "b", "c", "d", "e"].map((id) => ({ id, text: `Line ${id}.` }));
  const without = (drop: string) => five.filter((l) => l.id !== drop);

  it("drops a line a later nearly-full run no longer has, and lists every spelling a line was given", async () => {
    const id = await film();
    await ran(id, "voice", five);
    await ran(id, "voice", without("c").map((l) => (l.id === "b" ? { ...l, say: "Buy this now." } : l)));
    await ran(id, "voice", [{ id: "b", text: "Line b.", say: "Line bee." }]);
    await ran(id, "voice", [{ id: "b", text: "Line b." }]);
    expect(await told(id)).toEqual([["a", "Line a.", undefined], ["b", "Line b.", "Buy this now. / Line bee."], ["d", "Line d.", undefined], ["e", "Line e.", undefined]]);
  });

  // Hiding a line that is in the film is worse than showing one that is not, so a smaller run never removes anything.
  it("keeps every line after a retake of a few, in the same folder or another", async () => {
    const id = await film();
    await ran(id, "voice", five);
    await ran(id, "voice", five.slice(0, 3));
    await ran(id, "tries", [{ id: "a", text: "Line a." }]);
    expect((await told(id)).map((l) => l[0])).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("forgets the spellings of words a line no longer has", async () => {
    const id = await film();
    await ran(id, "voice", [{ id: "a", text: "Old words.", say: "Olde words." }]);
    await ran(id, "voice", [{ id: "a", text: "New words." }]);
    expect(await told(id)).toEqual([["a", "New words.", undefined]]);
  });

  it("You build: shows the approved script's lines, in its order, and nothing else", async () => {
    const id = await film({ videoType: "you_build", length: "70" });
    await db.pool.query("update lemo_films set script_approved = $2 where video_id = $1", [id, JSON.stringify({ lines: [{ id: "L1", text: "First." }, { id: "L2", text: "Second." }, { id: "L3", text: "Never voiced." }], sources: [{ claim: "c", confidence: "good", url: "https://example.org" }], invented: [] })]);
    await ran(id, "voice", [{ id: "L2", text: "Second, old." }, { id: "X9", text: "From an older script." }]);
    await ran(id, "voice", [{ id: "L2", text: "Second." }, { id: "L1", text: "First." }]);
    await ran(id, "tries", [{ id: "L2", text: "Second.", say: "Secund." }]);
    expect(await told(id)).toEqual([["L1", "First.", undefined], ["L2", "Second.", "Secund."]]);
  });
});

describe("lemo_import", () => {
  it("keeps what the voice was given when it differs from the shown words, inside what the owner approves", async () => {
    const id = await film();
    put(id, "one.mp4");
    await db.pool.query("insert into stage_runs (id, video_id, name, status, input_hash, result) values ('01920000-0000-7000-8000-000000000009', $1, 'lemo_voice', 'succeeded', 'v1', $2)",
      [id, JSON.stringify({ lines: [{ id: "a", text: "It opened in 1843.", say: "It opened in eighteen forty three.", seconds: 1 }, { id: "b", text: "Same words.", say: "Same words.", seconds: 1 }, { id: "c", text: "No say.", seconds: 1 }] })]);
    await bringIn(id);
    const script = (await latestContent(db.pool, id, "script"))!.body as { beats: Array<{ text: string; spoken_as?: string }>; narration: string };
    expect(script.beats.map((b) => b.spoken_as)).toEqual(["It opened in eighteen forty three.", undefined, undefined]);
    expect(script.narration).toBe("It opened in 1843. Same words. No say.");
    // the Queue approves the same narration, so it is given the same differences
    await advanceVideo(db.pool, queue, id, approvalReaders);
    const card = (await loadQueue(db.pool, new Set(), { videoId: id })).items.flatMap((i) => ("content" in i ? [i.content] : []))[0]!;
    expect(card.kind === "script" ? card.spoken.map((b) => b.spoken_as) : card.kind).toEqual(["It opened in eighteen forty three."]);
  });

  it("brings the film in, waits for the script approval, checks it, then waits for the video approval", async () => {
    const id = await film();
    put(id, "one.mp4");
    await advanceVideo(db.pool, queue, id, approvalReaders);
    expect((await db.pool.query("select 1 from stage_runs")).rowCount).toBe(0); // nothing runs before the film is brought in
    await bringIn(id);
    expect(await next(id)).toEqual({ kind: "wait_gate", gate: "script" });
    expect(await approvedScript(db.pool, id)).toMatchObject({ ok: false });
    await approve(id, "script");
    expect(await approvedScript(db.pool, id)).toMatchObject({ ok: true, script: { title: "How a fridge works. More words" } });
    await advanceVideo(db.pool, queue, id, approvalReaders);
    await advanceVideo(db.pool, queue, id, approvalReaders);
    const qa = (await db.pool.query<{ id: string }>("select id from stage_runs where video_id = $1 and name = 'qa'", [id])).rows[0]!;
    await work1(id, qa.id, "qa");
    expect(await next(id)).toEqual({ kind: "wait_gate", gate: "video" });
    // "Run again" on the check: it is the first step of this route, so there is no earlier step to chain from.
    expect((await forceRerunStage(db.pool, queue, id, "qa", approvalReaders)).enqueued).toHaveLength(1);
    const again = (await db.pool.query<{ id: string }>("select id from stage_runs where video_id = $1 and name = 'qa' and status = 'queued'", [id])).rows[0]!;
    await work1(id, again.id, "qa");
    await approve(id, "video");
    expect(await next(id)).toEqual({ kind: "wait_gate", gate: "evidence" }); // evidence is required by default, as for any video
    expect((await getLemoFilm(db.pool, id))!.filmSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("You build: the step refuses when an approval is gone, and copies nothing", async () => {
    const id = await film({ videoType: "you_build", length: "70" });
    put(id, "one.mp4");
    await db.pool.query("insert into stage_runs (id, video_id, name, status, input_hash) values ('01920000-0000-7000-8000-000000000001', $1, 'lemo_import', 'queued', 'h1')", [id]);
    await expect(work1(id, "01920000-0000-7000-8000-000000000001", "lemo_import")).rejects.toThrow("Approve the script and the picture in the app first.");
    expect((await getLemoFilm(db.pool, id))!.filmSha256).toBeNull();
    expect(await latestContent(db.pool, id, "script")).toBeNull();
  });

  it("fills the Evidence form from the session's out/evidence.json, unverified; a bad or linked file leaves it empty", async () => {
    const claim = { text: "The oven runs at 2.45 GHz.", kind: "sourced", source_url: "https://a.example/x", quote: "" };
    const id = await film();
    put(id, "one.mp4");
    writeFileSync(path.join(films, id, "out", "evidence.json"), JSON.stringify({ claims: [claim], verification: { ok: true, by: "owner" } }));
    await bringIn(id);
    expect((await latestContent(db.pool, id, "evidence"))!.body).toEqual({ claims: [claim] });
    const broken = await film();
    put(broken, "one.mp4");
    writeFileSync(path.join(films, broken, "out", "evidence.json"), "{not json");
    const linked = await film();
    put(linked, "one.mp4");
    writeFileSync(path.join(work, "outside.json"), JSON.stringify({ claims: [claim] }));
    symlinkSync(path.join(work, "outside.json"), path.join(films, linked, "out", "evidence.json"));
    for (const other of [broken, linked]) {
      await bringIn(other);
      expect((await latestContent(db.pool, other, "evidence"))!.body).toEqual({ claims: [] });
    }
  });

  it("says there is no film for a missing file, a half-written one and a link, and saves nothing", async () => {
    const missing = await film();
    await expect(bringIn(missing)).rejects.toThrow(NO_FILM);
    const half = await film();
    writeFileSync(path.join(films, half, "out", "final.mp4"), readFileSync(path.join(work, "one.mp4")).subarray(0, 3000));
    await expect(bringIn(half)).rejects.toThrow(NO_FILM);
    const linked = await film();
    symlinkSync(path.join(work, "one.mp4"), path.join(films, linked, "out", "final.mp4"));
    await expect(bringIn(linked)).rejects.toThrow(NO_FILM);
    const playlist = await film();
    writeFileSync(path.join(films, playlist, "out", "final.mp4"), "#EXTM3U\n#EXTINF:6,\nfile:///etc/hosts\n"); // not an MP4: never handed to ffmpeg
    await expect(bringIn(playlist)).rejects.toThrow(NO_FILM);
    for (const id of [missing, half, linked, playlist]) expect(await latestContent(db.pool, id, "script")).toBeNull();
  });

  it("voids the earlier approval when a new film is brought in", async () => {
    const id = await film();
    put(id, "one.mp4");
    await bringIn(id);
    await approve(id, "script");
    put(id, "two.mp4");
    await bringIn(id);
    expect((await approvalState(db.pool, id, "script")).approved).toBe(false);
    expect(await next(id)).toEqual({ kind: "wait_gate", gate: "script" });
  });

  it("adds app music when asked, keeping the length; with no music in the library it says so", async () => {
    const id = await film({ music: "app" });
    put(id, "one.mp4");
    await expect(bringIn(id)).rejects.toThrow("The audio library has no music.");
    await db.pool.query("update stage_runs set status = 'failed'");
    mkdirSync(path.join(root, "audio"), { recursive: true });
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=200:duration=2", path.join(root, "audio", "m.wav")]);
    await addAudioItem(db.pool, { kind: "music", name: "m", tags: [], source: "owned", licence: "own", provenance: {}, filePath: "m.wav", sha256: "a".repeat(64), durationS: 2, meanLufs: null, peakDbfs: null });
    await bringIn(id);
    const out = path.join(root, "videos", id, "final.mp4");
    expect(readFileSync(out).equals(readFileSync(path.join(work, "one.mp4")))).toBe(false);
    const seconds = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).toString());
    expect(Math.abs(seconds - 6)).toBeLessThan(0.5);
  });
});
