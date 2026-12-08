import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { KnownFailure } from "@/server/core/paid-call";
import { scriptSchema } from "@/server/core/script-contract";
import { createStageContext } from "@/server/core/stage-handler";
import { approvalReaders } from "@/server/db/approval-readers";
import { approveGate, liveGateHash, sendBack } from "@/server/db/approvals";
import { createFilm, loadFilm, raiseFilmLimit } from "@/server/db/films";
import { createPgPaidCallPorts } from "@/server/db/paid-call-adapter";
import { advanceVideo } from "@/server/db/pipeline";
import { claimStage, commitStage, failStage, getStage, insertQueuedStage } from "@/server/db/stages";
import { createVideoRow, addContent, latestContent } from "@/server/db/videos";
import { EngineLimitError } from "@/server/engine/limit";
import type { FilmBrief } from "@/server/mango/prompts";
import type { FilmLine } from "@/server/mango/voice";
import { resumeLimitedSteps } from "@/worker/engine-resume";
import { withAttempt } from "@/worker/stages/attempt";
import type { StageDeps } from "@/worker/stages/deps";
import { filmDraftAttempt, filmLookAttempt, filmRenderAttempt, type FilmStageDeps } from "@/worker/stages/film";
import { withTestDb, type TestDb } from "../../support/db";

// The two stages of a Mango film: research and plan, then (once the owner approved it) the film. The pipeline, database,
// approvals and engine runner are real; the AI, the voice and the renderer are stand-ins. No paid call is possible.

const FAKE = path.resolve("tests/fixtures/fake-film-claude.mjs");
const brief: FilmBrief = { topic: "How a microwave heats food", size: "1080x1920", seconds: [30, 60], lang: "en" };
const LINES: FilmLine[] = [{ id: "n01", text: "No flame here." }, { id: "n02", text: "It runs at 12 cm.", say: "It runs at twelve centimetres." }];
const PLAN_FILES = { "film/FACTS.md": "- Waves heat water | sourced | https://a.example/x | a maker says so\n- bad line", "film/TREATMENT.md": "# Treatment", "film/lines.json": JSON.stringify(LINES) };
const PLAN = { write: PLAN_FILES };
const BUILD = { write: { "film/TIMING.md": "shot 1: 0 to 3", "film/index.html": "<p>film</p>", "film/mix.py": "x" } };

let db: TestDb;
let root: string;
beforeAll(async () => {
  db = await withTestDb();
}, 120_000);
afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
  if (root) rmSync(root, { recursive: true, force: true });
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "mstages-")));
});

type Action = { write?: Record<string, string>; then?: "ok" | "limit" | "nosession" | "hang" | "spend" };
interface Rendered { finalPath: string; failures: string[] }

async function world(plan: Action[], o: { three?: boolean; cartoon?: { checkPictures?: true } } = {}) {
  const videoId = (await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: brief.topic })).id;
  await createFilm(db.pool, videoId, o.three ? { ...brief, style: "blender-3d" } : o.cartoon ? { ...brief, style: "cartoon-world", ...o.cartoon } : brief, 400, crypto.randomUUID(), { reviewFrames: !!(o.three || o.cartoon?.checkPictures) });
  const bin = path.join(root, "bin");
  mkdirSync(bin, { recursive: true });
  const say = (p: Action[]) => writeFileSync(path.join(bin, "plan.json"), JSON.stringify(p));
  say(plan);
  const engineRoot = path.join(root, "engine");
  const voiced: FilmLine[][] = [];
  const seen: { index: boolean[]; lines: string[] } = { index: [], lines: [] };
  const renders: Array<(out: string) => Rendered> = [];
  const good = (out: string): Rendered => {
    for (const [f, body] of [["final.mp4", "video"], ["poster.jpg", "jpg"], ["subtitles.srt", "srt"], ["CREDITS", "credits"]] as const) writeFileSync(path.join(out, f), body);
    return { finalPath: path.join(out, "final.mp4"), failures: [] };
  };
  /** A stand-in for the Mac's 3D renderer: `why` is what the helper says when it cannot draw. */
  const mac = { why: null as string | null, drawn: 0, cleaned: 0, exported: [] as string[], objectFails: null as Error | null };
  const three = {
    ready: async () => mac.why,
    clean: async () => void mac.cleaned++,
    run: async (_ctx: unknown, req: { job: { kind: string; times?: number[] } }) => {
      const dir = path.join(root, "videos", videoId, "mango", "stills");
      mkdirSync(dir, { recursive: true });
      mac.drawn++;
      const files = (req.job.times ?? []).map((t) => (writeFileSync(path.join(dir, `t_${t}.jpg`), `picture ${t} draw ${mac.drawn}`), `stills/t_${t}.jpg`));
      return { where: "gpu", files, code: 0, lines: [] };
    },
    finish: async () => ({ finalPath: "", mixPath: "" }),
    /** As the helper does: the model of film/obj_<name>.py as it is now; the old one goes first. */
    object: async (_ctx: unknown, _videoId: string, name: string) => {
      mac.exported.push(name);
      const film = path.join(root, "videos", videoId, "mango");
      rmSync(path.join(film, "objects3d"), { recursive: true, force: true });
      if (mac.objectFails) throw mac.objectFails;
      mkdirSync(path.join(film, "objects3d"), { recursive: true });
      const code = readFileSync(path.join(film, `obj_${name}.py`), "utf8");
      for (const ext of ["glb", "jpg", "json"]) writeFileSync(path.join(film, "objects3d", `${name}.${ext}`), `${ext} of ${code}`);
    },
  };
  const deps: FilmStageDeps = {
    ...((o.three || o.cartoon) && { renderer: three as unknown as FilmStageDeps["renderer"] }),
    db: db.pool, root, stage: {} as StageDeps,
    engine: { root: engineRoot, command: { cmd: process.execPath, prefix: [FAKE, bin] }, killGraceMs: 200 },
    override: (wiring) => ({
      voice: async (lines) => (voiced.push(lines), { durations: Object.fromEntries(lines.map((l) => [l.id, 2])), words: {}, warnings: [], spentMicroUsd: 0 }),
      render: async () => {
        seen.index.push(existsSync(path.join(wiring.workDir, "film", "index.html")));
        seen.lines.push(readFileSync(path.join(wiring.workDir, "film", "lines.json"), "utf8"));
        return (renders.shift() ?? good)(wiring.outDir);
      },
    }),
  };
  const handlers = { look: withAttempt({ db: db.pool, root }, filmLookAttempt(deps)), draft: withAttempt({ db: db.pool, root }, filmDraftAttempt(deps)), render: withAttempt({ db: db.pool, root }, filmRenderAttempt(deps)) };
  const queue = { calls: [] as string[], async enqueue(id: string) { queue.calls.push(id); return `job.${id}`; } };
  let abort = new AbortController();
  /** The worker stops (restart, shutdown or cancel); the next stage runs in a new one. */
  const stopWorker = () => abort.abort(new Error("cancelled"));
  const newWorker = () => void (abort = new AbortController());

  /** Runs one stage row as the worker does: claim, handler, commit or fail. */
  async function run(stageId: string) {
    const row = (await getStage(db.pool, stageId))!;
    const claim = (await claimStage(db.pool, { id: stageId, inputHash: row.inputHash, workerId: "w1", ttlMs: 600_000 }))!;
    const config = buildEngineConfig(new Map<string, unknown>([["engine.enabled", true]]));
    const ctx = createStageContext({ stage: { id: stageId, name: row.name, inputHash: row.inputHash, videoId }, claim, config, signal: abort.signal, paid: createPgPaidCallPorts(db.pool) }).ctx;
    try {
      const result = await handlers[row.name as "draft" | "look" | "render"](ctx);
      await commitStage(db.pool, claim, result);
      return result as { files: string[]; warnings?: string[] };
    } catch (e) {
      await failStage(db.pool, claim, e instanceof Error ? e.message : "failed");
      throw e;
    }
  }
  /** Moves the video on and runs the stage that appears; `name` is checked. */
  async function next(name: "draft" | "look" | "render") {
    await advanceVideo(db.pool, queue, videoId, approvalReaders);
    const row = (await db.pool.query<{ id: string; name: string }>("select id, name from stage_runs where video_id = $1 and status = 'queued'", [videoId])).rows[0];
    expect(row?.name).toBe(name);
    return run(row!.id);
  }
  /** Runs a stage handler again on its own row, as a redelivered job would. */
  const again = async (name: "draft" | "look" | "render") => run(await insertQueuedStage(db.pool, { videoId, name, inputHash: `again-${crypto.randomUUID()}` }));
  const session = async () => {
    const id = crypto.randomUUID();
    await db.pool.query("insert into sessions (id, token_hash, expires_at, absolute_expires_at) values ($1, $2, clock_timestamp() + interval '1 hour', clock_timestamp() + interval '7 days')", [id, `t-${id}`]);
    return { kind: "session" as const, sessionId: id };
  };
  const approve = async (gate: "script" | "look" = "script") => {
    await advanceVideo(db.pool, queue, videoId, approvalReaders);
    const live = (await liveGateHash(db.pool, videoId, gate))!;
    expect((await approveGate(db.pool, { videoId, gate, seenHash: live.hash, actor: await session() })).ok).toBe(true);
  };
  const back = async (note: string, gate: "script" | "look" = "script") => {
    await advanceVideo(db.pool, queue, videoId, approvalReaders);
    const live = (await liveGateHash(db.pool, videoId, gate))!;
    expect((await sendBack(db.pool, { videoId, gate, seenHash: live.hash, note, actor: await session() })).ok).toBe(true);
  };
  const runs = (): Array<{ args: string[]; prompt: string; inputs: Record<string, string>; had: string[] }> =>
    existsSync(path.join(bin, "log.jsonl")) ? readFileSync(path.join(bin, "log.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  const film = async () => (await loadFilm(db.pool, videoId))!;
  const arg = (i: number, flag: string) => runs()[i]!.args[runs()[i]!.args.indexOf(flag) + 1];
  /** What the AI would have left in the film's own folder. */
  const filmFile = (name: string, text: string) => writeFileSync(path.join(root, "videos", videoId, "mango", name), text);
  return { filmFile, session, mac, videoId, deps, say, engineRoot, voiced, seen, renders, queue, stopWorker, newWorker, next, again, approve, back, runs, film, arg };
}

describe("the plan stage", () => {
  it("saves the script, beats and facts for the owner, voices nothing, and may search the web", async () => {
    const w = await world([PLAN]);
    await w.next("draft");
    const script = (await latestContent(db.pool, w.videoId, "script"))!.body as Record<string, unknown>;
    expect(scriptSchema.safeParse(script).success).toBe(true);
    expect(script).toMatchObject({ lines: LINES, treatment: "# Treatment", skippedFacts: ["- bad line"] });
    expect((await latestContent(db.pool, w.videoId, "beats"))!.body).toEqual({ beats: script.beats });
    expect((await latestContent(db.pool, w.videoId, "evidence"))!.body).toMatchObject({ claims: [{ kind: "sourced", source_url: "https://a.example/x" }] });
    expect(w.arg(0, "--tools")).toContain("WebSearch");
    expect(w.voiced).toEqual([]);
    const f = await w.film();
    expect(f.state.gate?.id).toBe("treatment");
    expect(f.liveUsd).toBeCloseTo(f.state.spentUsd, 6);
    expect(f.state.spentUsd).toBeCloseTo(0.25, 6);
  }, 60_000);

  it("says which file the AI did not write", async () => {
    const w = await world([{ write: { "film/FACTS.md": "x" } }]);
    await expect(w.next("draft")).rejects.toThrow("The AI did not write film/TREATMENT.md.");
  }, 60_000);

  it("gives each send-back to the AI once, even the same note twice, and a redelivered job asks nothing", async () => {
    const w = await world([PLAN, PLAN, PLAN]);
    await w.next("draft");
    const first = (await latestContent(db.pool, w.videoId, "script"))!.sha256;
    await w.back("make it shorter");
    await w.next("draft");
    expect(w.runs()[1]!.inputs["notes.md"]).toBe("make it shorter");
    expect(w.arg(1, "--resume")).toBe(w.arg(0, "--session-id"));
    const second = (await latestContent(db.pool, w.videoId, "script"))!.sha256;
    expect(second).not.toBe(first); // the AI wrote the same files, yet it is a new plan the owner can approve
    await w.again("draft"); // the stage's end was lost after the film's state was saved
    expect(w.runs()).toHaveLength(2);
    await w.back("make it shorter");
    await w.next("draft");
    expect(w.runs()).toHaveLength(3);
    await w.approve();
  }, 60_000);

  it("is paused by the usage limit and resumes by itself", async () => {
    const w = await world([{ then: "limit" }, PLAN]);
    await expect(w.next("draft")).rejects.toBeInstanceOf(EngineLimitError);
    expect((await db.pool.query("select status from engine_runs where video_id = $1", [w.videoId])).rows).toEqual([{ status: "limit" }]);
    expect(await resumeLimitedSteps(db.pool, w.queue, approvalReaders, new Date(Date.now() + 48 * 3600_000))).toBe(1);
    expect((await db.pool.query("select name from stage_runs where video_id = $1 and status = 'queued'", [w.videoId])).rows).toEqual([{ name: "draft" }]);
  }, 60_000);

  it("stops the AI when the owner cancels", async () => {
    const w = await world([{ then: "hang" }]);
    const running = w.next("draft");
    for (let i = 0; i < 100 && w.runs().length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    w.stopWorker();
    await expect(running).rejects.toThrow(/cancelled/i);
    expect((await db.pool.query("select status from engine_runs where video_id = $1", [w.videoId])).rows).toEqual([{ status: "killed" }]);
  }, 60_000);

  it("after the worker stops in the middle of a run, the next try carries on in the same session", async () => {
    const w = await world([{ then: "hang" }, PLAN]);
    const running = w.next("draft");
    for (let i = 0; i < 100 && w.runs().length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    w.stopWorker();
    await expect(running).rejects.toThrow();
    expect((await w.film()).state).toMatchObject({ open: "treatment", session: w.arg(0, "--session-id") });
    w.newWorker();
    await w.again("draft");
    expect(w.arg(1, "--resume")).toBe(w.arg(0, "--session-id"));
    expect(w.runs()[1]!.prompt).toMatch(/^You were stopped part way/);
  }, 60_000);

  it("does nothing for a video without a film row", async () => {
    const w = await world([PLAN]);
    await db.pool.query("delete from films where video_id = $1", [w.videoId]);
    await expect(w.again("draft")).rejects.toThrow(/New video form/);
    await expect(w.again("render")).rejects.toThrow(/approved/);
    expect(w.runs()).toEqual([]);
  }, 60_000);
});

describe("the film stage", () => {
  it("runs nothing while the plan is not approved", async () => {
    const w = await world([PLAN]);
    await w.next("draft");
    await expect(w.again("render")).rejects.toThrow(/not approved/);
    expect(w.runs()).toHaveLength(1);
    expect(w.voiced).toEqual([]);
  }, 60_000);

  it("voices and draws the approved text, even when the files were changed, and saves the film and its papers", async () => {
    const w = await world([PLAN, BUILD]);
    await w.next("draft");
    await w.approve();
    const changed = JSON.stringify([{ id: "n01", text: "Buy this oven." }]);
    for (const f of [path.join(w.engineRoot, "videos", w.videoId, "engine", "work", "film", "lines.json"), path.join(root, "videos", w.videoId, "mango", "lines.json")]) writeFileSync(f, changed);
    const result = await w.next("render");
    expect(w.voiced).toEqual([LINES]);
    expect(JSON.parse(w.seen.lines[0]!)).toEqual(LINES);
    expect(result.files).toEqual(["final.mp4", "poster.jpg", "subtitles.srt", "CREDITS.txt"]);
    for (const f of result.files) expect(existsSync(path.join(root, "videos", w.videoId, f)), f).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(w.arg(1, "--tools")).not.toContain("WebSearch");
    await w.again("render"); // a redelivered job of a finished film
    expect(w.runs()).toHaveLength(2);
    expect(w.voiced).toHaveLength(1);
  }, 60_000);

  it("keeps a film whose checks still fail, and says what fails", async () => {
    const w = await world([PLAN, BUILD, {}]);
    await w.next("draft");
    await w.approve();
    const flawed = (out: string): Rendered => (writeFileSync(path.join(out, "final.mp4"), "v"), { finalPath: path.join(out, "final.mp4"), failures: ["loudness is -20 LUFS"] });
    w.renders.push(flawed, flawed);
    const result = await w.next("render");
    expect(result.warnings).toEqual(["loudness is -20 LUFS"]);
    expect(result.files).toEqual(["final.mp4"]);
    expect(w.runs()).toHaveLength(3); // plan, build, the one fix round
  }, 60_000);

  it("with no film file it fails, and the next try renders again from the saved code, after the work folder is gone", async () => {
    const w = await world([PLAN, BUILD, {}]);
    await w.next("draft");
    await w.approve();
    const none = (): Rendered => ({ finalPath: "", failures: ["The drawing step failed."] });
    w.renders.push(none, none);
    await expect(w.next("render")).rejects.toThrow(/could not be rendered: The drawing step failed\..*Run again/s);
    rmSync(w.engineRoot, { recursive: true, force: true }); // a container restart
    const result = await w.again("render");
    expect(result.files).toContain("final.mp4");
    expect(w.seen.index.at(-1)).toBe(true); // the drawing code came back before the render
    // the timings the drawing run wrote survive the restart and the approved files being put back
    expect(readFileSync(path.join(root, "videos", w.videoId, "mango", "TIMING.md"), "utf8")).toBe("shot 1: 0 to 3");
    expect(w.runs()).toHaveLength(3); // no new AI run
    expect(w.voiced).toHaveLength(1);
  }, 60_000);

  it("a plan can no longer be redone once it is approved and being made", async () => {
    const w = await world([PLAN, BUILD]);
    await w.next("draft");
    await w.approve();
    await w.next("render");
    await expect(w.again("draft")).rejects.toThrow(/already approved/);
    expect(w.runs()).toHaveLength(2);
  }, 60_000);
});

describe("a 3D film's test pictures", () => {
  const LOOK = { write: { "film/film.py": "DUR = 3", "film/FRAMES.json": "[1, 2]" } };
  const pictures = async (videoId: string) => (await latestContent(db.pool, videoId, "look_frames"))!.body as { files: string[]; filmSha: string; back: string | null };
  const stored = (videoId: string, f: string) => readFileSync(path.join(root, "videos", videoId, f), "utf8");

  it("are voiced, drawn and saved for the owner, and the render follows their approval", async () => {
    const w = await world([PLAN, LOOK, BUILD], { three: true });
    await w.next("draft");
    await w.approve();
    await w.next("look");
    expect(w.voiced).toEqual([LINES]);
    const shown = await pictures(w.videoId);
    expect(shown.files).toHaveLength(2);
    for (const f of shown.files) expect(stored(w.videoId, f)).toMatch(/^picture/);
    await advanceVideo(db.pool, w.queue, w.videoId, approvalReaders);
    expect((await db.pool.query("select 1 from stage_runs where video_id = $1 and name = 'render'", [w.videoId])).rowCount).toBe(0);
    expect(w.mac.drawn).toBe(1);
    await w.approve("look");
    const result = await w.next("render");
    expect(result.files).toContain("final.mp4");
    expect(w.runs()).toHaveLength(3); // plan, pictures, build
    expect(w.voiced).toHaveLength(1);
  }, 60_000);

  it("sent back: the note is given once and new pictures are made", async () => {
    const w = await world([PLAN, LOOK, LOOK, LOOK], { three: true });
    await w.next("draft");
    await w.approve();
    await w.next("look");
    const first = await pictures(w.videoId);
    await w.back("closer on the key", "look");
    await w.next("look");
    expect(w.runs()[2]!.inputs["notes.md"]).toBe("closer on the key");
    const second = await pictures(w.videoId);
    expect(second.files).not.toEqual(first.files);
    expect(second.back).not.toBeNull();
    await w.again("look"); // a redelivered job draws and asks nothing
    expect(w.runs()).toHaveLength(3);
    expect((await pictures(w.videoId)).files).toEqual(second.files);
  }, 60_000);

  it("no AI and no voice when the helper is not ready", async () => {
    const w = await world([PLAN, LOOK], { three: true });
    w.mac.why = null;
    await w.next("draft");
    await w.approve();
    w.mac.why = "3D films need the Mac render helper with Blender: the render helper does not answer.";
    await expect(w.next("look")).rejects.toThrow(/does not answer/);
    expect(w.runs()).toHaveLength(1);
    expect(w.voiced).toEqual([]);
  }, 60_000);

  it("the usage limit pauses the step and it resumes by itself", async () => {
    const w = await world([PLAN, { then: "limit" }, LOOK], { three: true });
    await w.next("draft");
    await w.approve();
    await expect(w.next("look")).rejects.toBeInstanceOf(EngineLimitError);
    expect(await resumeLimitedSteps(db.pool, w.queue, approvalReaders, new Date(Date.now() + 48 * 3600_000))).toBe(1);
    await w.next("look");
    expect((await pictures(w.videoId)).files).toHaveLength(2);
    expect(w.voiced).toHaveLength(1);
  }, 60_000);

  it("a render without an approval of the pictures does nothing", async () => {
    const w = await world([PLAN, LOOK, BUILD], { three: true });
    await w.next("draft");
    await w.approve();
    await expect(w.again("render")).rejects.toThrow(/test pictures/);
    await w.next("look");
    await expect(w.again("render")).rejects.toThrow(/test pictures/);
    expect(w.runs()).toHaveLength(2);
  }, 60_000);

  it("stopped at its limit while drawing, it continues after Allow more", async () => {
    const w = await world([PLAN, { then: "spend" }, LOOK], { three: true });
    await w.next("draft");
    await w.approve();
    await expect(w.next("look")).rejects.toThrow(/over its ₹400 limit/);
    expect((await raiseFilmLimit(db.pool, w.videoId, 400, 600, await w.session())).ok).toBe(true);
    await w.again("look");
    expect((await pictures(w.videoId)).files).toHaveLength(2);
  }, 60_000);

  it("with the helper off at Approve, the render fails with the reason, keeps the approval, and Run again works", async () => {
    const w = await world([PLAN, LOOK, BUILD], { three: true });
    await w.next("draft");
    await w.approve();
    await w.next("look");
    await w.approve("look");
    w.mac.why = "3D films need the Mac render helper with Blender: the render helper does not answer.";
    await expect(w.next("render")).rejects.toThrow(/does not answer/);
    expect((await w.film()).state.gate?.id).toBe("look");
    expect(w.runs()).toHaveLength(2);
    w.mac.why = null;
    expect((await w.again("render")).files).toContain("final.mp4");
  }, 60_000);

  it("a film that is not 3D has no pictures step", async () => {
    const w = await world([PLAN]);
    await w.next("draft");
    await w.approve();
    await expect(w.again("look")).rejects.toThrow(/Only a 3D film/);
    expect(w.runs()).toHaveLength(1);
  }, 60_000);
});

describe("a browser cartoon film", () => {
  const LOOK = { write: { "film/film.js": "export const DUR = 3;", "film/FRAMES.json": "[1, 2]" } };
  const DRAWN = { write: { "film/TIMING.md": "shot 1: 0 to 3", "film/film.js": "export const DUR = 3;", "film/index.html": "<p>film</p>", "film/mix.py": "x" } };
  const shown = async (videoId: string) => (await latestContent(db.pool, videoId, "look_frames"))!.body as { files: string[]; filmSha: string };

  it("spends nothing when this computer cannot draw it", async () => {
    const w = await world([PLAN], { cartoon: {} });
    w.mac.why = "The browser cartoon world needs the render helper with a graphics chip: the render helper does not answer.";
    await expect(w.next("draft")).rejects.toThrow(/graphics chip/);
    expect(w.runs()).toHaveLength(0);
    expect(w.voiced).toEqual([]);
  }, 60_000);

  it("goes from the plan to the film with no test pictures when the box is off", async () => {
    const w = await world([PLAN, DRAWN], { cartoon: {} });
    await w.next("draft");
    await w.approve();
    expect((await w.next("render")).files).toContain("final.mp4");
    expect(w.runs()).toHaveLength(2);
    expect(w.mac.cleaned).toBe(0); // it has no drawn frames of its own to clear
    await expect(w.again("look")).rejects.toThrow(/test pictures/);
  }, 60_000);

  it("applies a send-back of the finished film in the worker, once", async () => {
    const w = await world([PLAN, DRAWN, { write: { "film/film.js": "export const DUR = 3; // ramps" } }], { cartoon: {} });
    await w.next("draft");
    await w.approve();
    await w.next("render");
    await advanceVideo(db.pool, w.queue, w.videoId, approvalReaders);
    const qa = (await db.pool.query<{ id: string }>("select id from stage_runs where video_id = $1 and name = 'qa' and status = 'queued'", [w.videoId])).rows[0]!.id;
    const claim = (await claimStage(db.pool, { id: qa, inputHash: (await getStage(db.pool, qa))!.inputHash, workerId: "w1", ttlMs: 60_000 }))!;
    await addContent(db.pool, w.videoId, "video", { body: { cut: 1 }, sha256: "a".repeat(64), producedBy: qa });
    await commitStage(db.pool, claim, {});
    const live = (await liveGateHash(db.pool, w.videoId, "video"))!;
    expect((await sendBack(db.pool, { videoId: w.videoId, gate: "video", seenHash: live.hash, note: "add ramps", actor: await w.session() })).ok).toBe(true);
    expect((await w.next("render")).files).toContain("final.mp4");
    expect(w.runs()).toHaveLength(3);
    expect(w.runs()[2]!.inputs["notes.md"]).toBe("add ramps");
    await w.again("render"); // the stage's end was lost after the film's state was saved
    expect(w.runs()).toHaveLength(3);
  }, 60_000);

  it("stops at test pictures when the box is ticked, and renders only once they are approved", async () => {
    const w = await world([PLAN, LOOK, DRAWN], { cartoon: { checkPictures: true } });
    await w.next("draft");
    await w.approve();
    await expect(w.again("render")).rejects.toThrow(/test pictures/);
    await w.next("look");
    expect((await shown(w.videoId)).files).toHaveLength(2);
    await expect(w.again("render")).rejects.toThrow(/test pictures/);
    await w.approve("look");
    expect((await w.next("render")).files).toContain("final.mp4");
  }, 60_000);

  it("a changed .js file changes the test pictures' fingerprint", async () => {
    const code = (extra: string) => ({ write: { ...LOOK.write, "film/shapes.js": extra } });
    const w = await world([PLAN, code("// one"), code("// two")], { cartoon: { checkPictures: true } });
    await w.next("draft");
    await w.approve();
    await w.next("look");
    const first = (await shown(w.videoId)).filmSha;
    w.mac.drawn = 0; // the same pictures again, so only the code differs
    await w.back("again", "look");
    await w.next("look");
    expect((await shown(w.videoId)).filmSha).not.toBe(first);
  }, 60_000);

  it("a changed .js file in a subfolder changes the test pictures' fingerprint", async () => {
    const code = (extra: string) => ({ write: { ...LOOK.write, "film/lib/shapes.js": extra } });
    const w = await world([PLAN, code("// one"), code("// two")], { cartoon: { checkPictures: true } });
    await w.next("draft");
    await w.approve();
    await w.next("look");
    const first = (await shown(w.videoId)).filmSha;
    w.mac.drawn = 0; // the same pictures again, so only the code differs
    await w.back("again", "look");
    await w.next("look");
    expect((await shown(w.videoId)).filmSha).not.toBe(first);
  }, 60_000);
});

describe("a film's own new objects", () => {
  const LOOK = { write: { "film/film.py": "DUR = 3", "film/FRAMES.json": "[1, 2]", "film/obj_crane.py": "crane one" } };
  const body = async (videoId: string) => (await latestContent(db.pool, videoId, "look_frames"))!.body as { filmSha: string; objects: string[] };
  const stored = (videoId: string, f: string) => path.join(root, "videos", videoId, f);
  const FILES = ["object-crane.glb", "object-crane.jpg", "object-crane.json"];

  async function atRender(o: { failing?: Error } = {}) {
    const w = await world([PLAN, LOOK, BUILD], { three: true });
    await w.next("draft");
    await w.approve();
    await w.next("look");
    await w.approve("look");
    w.mac.objectFails = o.failing ?? null;
    return w;
  }

  it("are named on the test pictures, and none when there are none", async () => {
    const w = await world([PLAN, LOOK], { three: true });
    await w.next("draft");
    await w.approve();
    await w.next("look");
    expect((await body(w.videoId)).objects).toEqual(["crane"]);
  }, 60_000);

  it("a changed object file changes the test pictures' fingerprint", async () => {
    const shas: string[] = [];
    for (const crane of ["crane one", "crane two"]) {
      await db.reset();
      rmSync(root, { recursive: true, force: true });
      root = realpathSync(mkdtempSync(path.join(tmpdir(), "mstages-")));
      const w = await world([PLAN, { write: { ...LOOK.write, "film/obj_crane.py": crane } }], { three: true });
      await w.next("draft");
      await w.approve();
      await w.next("look");
      shas.push((await body(w.videoId)).filmSha);
    }
    // the stand-in pictures are the same both times: only the object file differs
    expect(shas[0]).not.toBe(shas[1]);
  }, 120_000);

  it("the film step keeps each one's model file, picture and facts, again on every try, from the file as it is then", async () => {
    const w = await atRender();
    const result = (await w.next("render")) as unknown as { files: string[]; objects: string[] };
    expect(result.objects).toEqual(["crane"]);
    expect(result.files).toEqual(expect.arrayContaining(["final.mp4", ...FILES]));
    expect(readFileSync(stored(w.videoId, "object-crane.glb"), "utf8")).toBe("glb of crane one");
    w.filmFile("obj_crane.py", "crane two");
    const again = (await w.again("render")) as unknown as { files: string[]; objects: string[] };
    expect(again.objects).toEqual(["crane"]);
    expect(again.files).toEqual(expect.arrayContaining(FILES));
    expect(readFileSync(stored(w.videoId, "object-crane.glb"), "utf8")).toBe("glb of crane two");
    expect(w.mac.exported).toEqual(["crane", "crane"]);
  }, 60_000);

  it("one that cannot be made into a file does not stop the film, and is not listed", async () => {
    const w = await atRender({ failing: new KnownFailure("FILM ERROR: obj_crane.py: too many triangles") });
    const result = (await w.next("render")) as unknown as { files: string[]; objects: string[] };
    expect(result.files).toContain("final.mp4");
    expect(result.objects).toEqual([]);
    expect(result.files.some((f) => f.startsWith("object-"))).toBe(false);
  }, 60_000);

  it("a stop while one is made stops the step", async () => {
    const w = await atRender({ failing: new Error("cancelled") });
    await expect(w.next("render")).rejects.toThrow("cancelled");
  }, 60_000);
});
