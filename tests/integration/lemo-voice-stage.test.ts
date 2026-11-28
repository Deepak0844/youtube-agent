import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { LEMO_DEFAULTS } from "@/server/core/lemo";
import { createStageContext } from "@/server/core/stage-handler";
import { createPgPaidCallPorts } from "@/server/db/paid-call-adapter";
import { createLemoVideo, getLemoFilm } from "@/server/db/lemo-films";
import { lemoRunState, requestLemoVoice, spokenLines } from "@/server/db/lemo-requests";
import { approveYouBuild, youBuildView } from "@/server/db/you-build";
import { claimStage } from "@/server/db/stages";
import { runChild } from "@/server/render/child";
import { createFakeVoice } from "@/server/providers/voice/fake";
import { prepareAttempt } from "@/worker/stages/attempt";
import type { StageDeps } from "@/worker/stages/deps";
import { lemoVoiceAttempt } from "@/worker/stages/lemo-voice";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
let root: string;
let films: string;
const config = buildEngineConfig(new Map());
const queue = { enqueue: async () => ({}) as never };
const asked: Array<{ override?: unknown }> = [];

beforeAll(async () => {
  db = await withTestDb();
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "lemo-voice-")));
  films = realpathSync(mkdtempSync(path.join(tmpdir(), "lemo-films-")));
  process.env.LEMO_FILMS_ROOT = films;
});
afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  rmSync(films, { recursive: true, force: true });
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
  asked.length = 0;
  await db.pool.query("insert into budgets (scope, cap_micro_usd) values ('video:lemo', 5000000), ('day', 15000000), ('month', 100000000)");
});

const fake = createFakeVoice();
const deps = (): StageDeps => ({
  db: db.pool, root, mix: { runChild: (s) => runChild(s, {}), audioRoot: path.join(root, "audio") },
  voiceFor: async (a) => (asked.push(a), { provider: fake.forScopes(a.budgetScopes), providerId: "fake", voice: "fake" }),
} as StageDeps);

async function film() {
  const id = await createLemoVideo(db.pool, { topic: "t", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "Demo Voice" } });
  mkdirSync(path.join(films, id), { recursive: true });
  return id;
}
async function run(id: string, request: unknown, with_: StageDeps = deps()) {
  const asked = await requestLemoVoice(db.pool, queue, id, request);
  if (!asked.ok) throw new Error(asked.message);
  const { input_hash } = (await db.pool.query<{ input_hash: string }>("select input_hash from stage_runs where id = $1", [asked.stageRunId])).rows[0]!;
  const claim = (await claimStage(db.pool, { id: asked.stageRunId, inputHash: input_hash, workerId: "t", ttlMs: 600_000 }))!;
  const ctx = createStageContext({ stage: { id: asked.stageRunId, videoId: id, name: "lemo_voice", inputHash: input_hash }, claim, config, signal: new AbortController().signal, paid: createPgPaidCallPorts(db.pool) }).ctx;
  await prepareAttempt(ctx, root);
  return { out: await lemoVoiceAttempt(with_, { helper: null })(ctx), runId: asked.stageRunId };
}
const two = { lines: [{ id: "a", text: "One fine line." }, { id: "b", text: "Two fine lines here." }], out: "voice" };

describe("lemo_voice", () => {
  it("writes each line and dur.json like lemo's tts.py, with the film's own voice", async () => {
    const id = await film();
    const { out } = await run(id, two);
    const dir = path.join(films, id, "voice");
    expect(readdirSync(dir).sort()).toEqual(["a.wav", "b.wav", "dur.json"]);
    const dur = JSON.parse(readFileSync(path.join(dir, "dur.json"), "utf8"));
    expect(dur.a).toBeGreaterThan(0);
    expect(out.result?.lines).toMatchObject([{ id: "a", text: "One fine line." }, { id: "b" }]);
    expect(asked[0]!.override).toEqual({ provider: "voicestudio", voice: "Demo Voice" });
    expect((await getLemoFilm(db.pool, id))!.voiceMicroUsd).toBeGreaterThanOrEqual(0);
  });

  it("refuses bad ids, folders and requests, and writes nothing", async () => {
    const id = await film();
    for (const bad of [{ lines: [{ id: "../x", text: "t" }], out: "v" }, { lines: [{ id: "a", text: "t" }, { id: "a", text: "u" }], out: "v" }, { lines: two.lines, out: "../.." }, { lines: [], out: "v" }]) {
      await expect(run(id, bad)).rejects.toThrow("Lines need unique ids");
    }
    symlinkSync(root, path.join(films, id, "voice"));
    await expect(run(id, two)).rejects.toThrow(/folder/);
    expect(existsSync(path.join(root, "a.wav"))).toBe(false);
  });

  it("stops when the voice has used up the film's limit", async () => {
    const id = await film();
    await db.pool.query("update lemo_films set voice_micro_usd = 10000000 where video_id = $1", [id]);
    await expect(run(id, two)).rejects.toThrow("The ₹300 limit for this film is used up.");
  });

  it("refuses a request that would cost more than the film has left, before paying", async () => {
    const id = await film();
    const dear = createFakeVoice({ priceMicroUsd: 2_000_000 }); // about ₹190 a line
    await expect(run(id, two, { ...deps(), voiceFor: async (a) => ({ provider: dear.forScopes(a.budgetScopes), providerId: "fake", voice: "fake" }) })).rejects.toThrow("more than this film has left");
    expect((await db.pool.query("select 1 from spend_intents")).rowCount).toBe(0);
  });

  it("only knows runs of its own video", async () => {
    const a = await film();
    const b = await film();
    const asked = await requestLemoVoice(db.pool, queue, a, two);
    if (!asked.ok) throw new Error("not asked");
    expect(await lemoRunState(db.pool, a, asked.stageRunId)).toEqual({ status: "running" });
    expect(await lemoRunState(db.pool, b, asked.stageRunId)).toBeNull();
  });

  it("You build: voices only approved words, says the 'say' spelling, and remakes only a changed line", async () => {
    const id = await createLemoVideo(db.pool, { topic: "t", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "Demo Voice", videoType: "you_build", length: "70" } });
    mkdirSync(path.join(films, id, "youbuild"), { recursive: true });
    const script = JSON.stringify({ lines: two.lines, sources: [{ claim: "c", confidence: "good", url: "https://example.org" }], invented: [] });
    const file = path.join(films, id, "youbuild", "script.json");
    writeFileSync(file, script);
    await expect(run(id, two)).rejects.toThrow("Approve the script in the app first.");
    expect((await db.pool.query("select 1 from stage_runs")).rowCount).toBe(0);
    await approveYouBuild(db.pool, id, "script", createHash("sha256").update(script).digest("hex"));
    await expect(run(id, { ...two, lines: [{ id: "a", text: "Other words." }] })).rejects.toThrow("Line a is not in the approved script.");

    const heard: string[] = [];
    const spy: StageDeps = { ...deps(), voiceFor: async (a) => { const p = fake.forScopes(a.budgetScopes); return { provider: { ...p, synthesise: (ctx, x) => (heard.push(x.text), p.synthesise(ctx, x)) }, providerId: "fake", voice: "fake" }; } };
    const first = await run(id, two, spy);
    expect(heard).toEqual(["One fine line.", "Two fine lines here."]);
    await db.pool.query("update stage_runs set status = 'succeeded', result = $2 where id = $1", [first.runId, JSON.stringify(first.out.result)]);

    heard.length = 0;
    const retake = await run(id, { ...two, lines: [two.lines[0], { ...two.lines[1], say: "Too fine lines here." }] }, spy);
    expect(heard).toEqual(["Too fine lines here."]);
    expect(retake.out.result?.lines).toMatchObject([{ id: "a", text: "One fine line." }, { id: "b", text: "Two fine lines here.", say: "Too fine lines here." }]);
    await db.pool.query("update stage_runs set status = 'succeeded', result = $2 where id = $1", [retake.runId, JSON.stringify(retake.out.result)]);
    expect((await spokenLines(db.pool, id)).map((l) => l.text)).toEqual(["One fine line.", "Two fine lines here."]);
    expect((await youBuildView(db.pool, id)).says).toEqual([{ id: "b", text: "Two fine lines here.", say: "Too fine lines here." }]);
  });

  it("You build: a run whose approval was removed afterwards speaks nothing", async () => {
    const id = await createLemoVideo(db.pool, { topic: "t", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "Demo Voice", videoType: "you_build", length: "70" } });
    mkdirSync(path.join(films, id, "youbuild"), { recursive: true });
    const script = JSON.stringify({ lines: two.lines, sources: [{ claim: "c", confidence: "good", url: "https://example.org" }], invented: [] });
    const file = path.join(films, id, "youbuild", "script.json");
    writeFileSync(file, script);
    await approveYouBuild(db.pool, id, "script", createHash("sha256").update(script).digest("hex"));
    const spy: StageDeps = { ...deps(), voiceFor: async () => { throw new Error("must not get this far"); } };
    const asked = await requestLemoVoice(db.pool, queue, id, two);
    if (!asked.ok) throw new Error(asked.message);
    writeFileSync(file, script.replace("One fine line.", "Changed."));
    const { input_hash } = (await db.pool.query<{ input_hash: string }>("select input_hash from stage_runs where id = $1", [asked.stageRunId])).rows[0]!;
    const claim = (await claimStage(db.pool, { id: asked.stageRunId, inputHash: input_hash, workerId: "t", ttlMs: 600_000 }))!;
    const ctx = createStageContext({ stage: { id: asked.stageRunId, videoId: id, name: "lemo_voice", inputHash: input_hash }, claim, config, signal: new AbortController().signal, paid: createPgPaidCallPorts(db.pool) }).ctx;
    await prepareAttempt(ctx, root);
    await expect(lemoVoiceAttempt(spy, { helper: null })(ctx)).rejects.toThrow("Approve the script in the app first.");
  });
});
