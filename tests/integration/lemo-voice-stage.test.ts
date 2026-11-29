import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { LEMO_DEFAULTS } from "@/server/core/lemo";
import { KnownFailure, safeReason } from "@/server/core/paid-call";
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
async function run(id: string, request: unknown, with_: StageDeps = deps(), opts: Partial<Parameters<typeof lemoVoiceAttempt>[1]> = {}) {
  const asked = await requestLemoVoice(db.pool, queue, id, request);
  if (!asked.ok) throw new Error(asked.message);
  const { input_hash } = (await db.pool.query<{ input_hash: string }>("select input_hash from stage_runs where id = $1", [asked.stageRunId])).rows[0]!;
  const claim = (await claimStage(db.pool, { id: asked.stageRunId, inputHash: input_hash, workerId: "t", ttlMs: 600_000 }))!;
  const ctx = createStageContext({ stage: { id: asked.stageRunId, videoId: id, name: "lemo_voice", inputHash: input_hash }, claim, config, signal: new AbortController().signal, paid: createPgPaidCallPorts(db.pool) }).ctx;
  await prepareAttempt(ctx, root);
  return { out: await lemoVoiceAttempt(with_, { helper: idle, check: accept, ...opts })(ctx), runId: asked.stageRunId };
}
const accept = async () => ({ problem: null, warning: null });
/** A session that has used nothing yet: the default fake voice charges, and paid lines need to know the session's cost. */
const idle = { state: async () => ({ status: "running", sessionId: "s", costUsd: 0 }), setCap: async () => ({ ok: true }) } as never;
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

  it("a line that never passes fails the step by name, writes no files, and keeps the good lines", async () => {
    const id = await film();
    const check = async (a: { expected: string[] }) => ({ problem: a.expected.includes("Two fine lines here.") ? 'wrong words, heard: "bus"' : null, warning: null });
    const free = createFakeVoice({ priceMicroUsd: 0 });
    await expect(run(id, two, { ...deps(), voiceFor: async (x) => ({ provider: free.forScopes(x.budgetScopes), providerId: "fake", voice: "fake" }) }, { check })).rejects.toThrow(/^Voice check failed: b\. Change "say".*b: wrong words, heard: "bus"/);
    expect(existsSync(path.join(films, id, "voice"))).toBe(false);
    expect((await db.pool.query("select 1 from voice_lines")).rowCount).toBe(1);
  });

  it("a paid voice gets one take, and its spend counts even when the line fails", async () => {
    const id = await film();
    const paid = createFakeVoice({ priceMicroUsd: 1000 });
    let looked = 0;
    const check = async () => (looked++, { problem: "wrong words", warning: null });
    const limits: number[] = [];
    const helper = { state: async () => ({ status: "running", sessionId: "s", costUsd: 0 }), setCap: async (_id: string, usd: number) => void limits.push(usd) } as never;
    await expect(run(id, { ...two, lines: [two.lines[0]] }, { ...deps(), voiceFor: async (a) => ({ provider: paid.forScopes(a.budgetScopes), providerId: "fake", voice: "fake" }) }, { check, helper })).rejects.toThrow("Voice check failed: a.");
    expect(looked).toBe(1);
    expect((await getLemoFilm(db.pool, id))!.voiceMicroUsd).toBe(1000);
    expect(limits).toHaveLength(1);
  });

  it("without speech-to-text nothing is voiced or paid", async () => {
    const id = await film();
    const spy: StageDeps = { ...deps(), voiceFor: async () => { throw new Error("must not get this far"); } };
    await expect(run(id, two, spy, { check: undefined })).rejects.toThrow("speech-to-text");
    await expect(run(await film(), two, spy, { check: undefined, transcriber: async () => { throw new KnownFailure("Set the VoiceStudio address."); } })).rejects.toThrow("Set the VoiceStudio address.");
    expect((await db.pool.query("select 1 from spend_intents")).rowCount).toBe(0);
  });

  const dearish = createFakeVoice({ priceMicroUsd: 100_000 }); // about ₹10 a line
  const paidDeps = (): StageDeps => ({ ...deps(), voiceFor: async (a) => ({ provider: dearish.forScopes(a.budgetScopes), providerId: "fake", voice: "fake" }) });
  const spent = (costUsd: number | null) => ({ state: async () => ({ status: "running", sessionId: "s", costUsd }), setCap: async () => ({ ok: true }) }) as never;
  const accepts = async () => ({ problem: null, warning: null });

  it("counts what the Claude session has used before buying paid lines", async () => {
    const id = await film(); // ₹300; $3 is about ₹285, and two lines are about ₹19
    await expect(run(id, two, paidDeps(), { check: accepts, helper: spent(3) })).rejects.toThrow("With what the film's Claude session has already used, these lines would pass the ₹300 limit.");
    expect((await db.pool.query("select 1 from spend_intents")).rowCount).toBe(0);
    expect((await run(await film(), two, paidDeps(), { check: accepts, helper: spent(2) })).out.result?.paidLines).toBe(2);
  });

  it("buys nothing when the session's cost cannot be read; the free voice does not need it", async () => {
    for (const helper of [spent(null), null, { state: async () => null } as never]) {
      await expect(run(await film(), two, paidDeps(), { check: accepts, helper })).rejects.toThrow("Paid voice needs the Claude session's cost, which cannot be read, so the ₹300 limit cannot be checked.");
    }
    expect((await db.pool.query("select 1 from spend_intents")).rowCount).toBe(0);
  });

  it("uses the highest session cost the app has seen, even if the helper now reports less", async () => {
    const id = await film();
    await db.pool.query("update lemo_films set session_id = 's', session_usd_micro = 3000000 where video_id = $1", [id]);
    await expect(run(id, two, paidDeps(), { check: accepts, helper: spent(0.1) })).rejects.toThrow("would pass the ₹300 limit");
  });

  it("does not count lines it already has when deciding whether paid lines fit", async () => {
    const id = await film();
    const first = await run(id, two, paidDeps(), { check: accepts, helper: spent(2) });
    await db.pool.query("update stage_runs set status = 'succeeded', result = $2 where id = $1", [first.runId, JSON.stringify(first.out.result)]);
    // both lines are saved: asking again costs nothing, even with the session now close to the limit
    expect((await run(id, two, paidDeps(), { check: accepts, helper: spent(2.9) })).out.result?.paidLines).toBe(0);
  });

  it("records the folder each run wrote to", async () => {
    expect((await run(await film(), two)).out.result).toMatchObject({ out: "voice" });
  });

  it("names every failed line even though a stored error is cut at 200 characters", async () => {
    const lines = Array.from({ length: 12 }, (_, i) => ({ id: `L${String(i + 1).padStart(2, "0")}`, text: `Line number ${i + 1} here.` }));
    const err = await run(await film(), { lines, out: "voice" }, deps(), { check: async () => ({ problem: `wrong words, heard: "${"x".repeat(120)}"`, warning: null }) }).catch((e: Error) => e);
    for (const l of lines) expect(safeReason(err)).toContain(l.id);
    expect(safeReason(err)).toContain('Change "say"');
  });

  it("a warning reaches the session", async () => {
    const id = await film();
    const { out, runId } = await run(id, two, deps(), { check: async () => ({ problem: null, warning: "check this one" }) });
    await db.pool.query("update stage_runs set status = 'succeeded', result = $2 where id = $1", [runId, JSON.stringify(out.result)]);
    expect(await lemoRunState(db.pool, id, runId)).toMatchObject({ status: "done", lines: [{ id: "a", warning: "check this one" }, { id: "b" }] });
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
    await expect(lemoVoiceAttempt(spy, { helper: idle, check: accept })(ctx)).rejects.toThrow("Approve the script in the app first.");
  });
});
