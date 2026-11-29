import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { LEMO_DEFAULTS } from "@/server/core/lemo";
import { createStageContext, type StageContext } from "@/server/core/stage-handler";
import { createLemoVideo } from "@/server/db/lemo-films";
import { requestLemoVoice } from "@/server/db/lemo-requests";
import { createPgPaidCallPorts } from "@/server/db/paid-call-adapter";
import { claimStage } from "@/server/db/stages";
import { createFakeVoice } from "@/server/providers/voice/fake";
import type { VoiceProvider } from "@/server/providers/voice";
import { prepareAttempt } from "@/worker/stages/attempt";
import type { StageDeps, VoiceChoice } from "@/worker/stages/deps";
import { speakLines, type LineCheck } from "@/worker/stages/speak-lines";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
let root: string;
const config = buildEngineConfig(new Map());

beforeAll(async () => {
  db = await withTestDb();
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "lemo-takes-")));
});
afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
  await db.pool.query("insert into budgets (scope, cap_micro_usd) values ('video:lemo', 5000000), ('day', 15000000), ('month', 100000000)");
});

/** A claimed lemo_voice run. `context()` gives a fresh context on the same run: what a restarted attempt sees. */
async function claimed() {
  const video = await createLemoVideo(db.pool, { topic: "t", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "Demo Voice" } });
  const asked = await requestLemoVoice(db.pool, { enqueue: async () => ({}) as never }, video, { lines: [{ id: "a", text: "x" }], out: "voice" });
  if (!asked.ok) throw new Error(asked.message);
  const { input_hash } = (await db.pool.query<{ input_hash: string }>("select input_hash from stage_runs where id = $1", [asked.stageRunId])).rows[0]!;
  const claim = (await claimStage(db.pool, { id: asked.stageRunId, inputHash: input_hash, workerId: "t", ttlMs: 600_000 }))!;
  return async (): Promise<StageContext> => {
    const ctx = createStageContext({ stage: { id: asked.stageRunId, videoId: video, name: "lemo_voice", inputHash: input_hash }, claim, config, signal: new AbortController().signal, paid: createPgPaidCallPorts(db.pool) }).ctx;
    await prepareAttempt(ctx, root);
    return ctx;
  };
}

function voice(priceMicroUsd = 0) {
  const calls: Array<{ text: string; seed?: number }> = [];
  const inner = createFakeVoice({ priceMicroUsd }).forScopes(["day"]);
  const provider: VoiceProvider = { ...inner, synthesise: (ctx, a) => (calls.push({ text: a.text, seed: a.seed }), inner.synthesise(ctx, a)) };
  const choice: VoiceChoice = { provider, providerId: "fake", voice: `v-${Math.random()}` };
  return { calls, choice };
}
const deps = (): StageDeps => ({ db: db.pool, root }) as StageDeps;
const saved = async () => (await db.pool.query<{ n: number }>("select count(*)::int as n from voice_lines")).rows[0]!.n;
/** Rejects the first `bad` takes it is shown. */
const rejecting = (bad: number, maxTakes = 3, extra: Partial<LineCheck> = {}): LineCheck => ({ maxTakes, reject: async () => (bad-- > 0 ? "wrong words" : null), ...extra });

describe("speakLines with a check", () => {
  it("a good first take is made once", async () => {
    const v = voice();
    const r = await speakLines(deps(), await (await claimed())(), "en", v.choice, ["One line."], rejecting(0));
    expect([v.calls.length, r.rows.length, r.bad, await saved()]).toEqual([1, 1, [], 1]);
  });

  it("a bad take is made again with a new seed, and only the good one is saved", async () => {
    const v = voice();
    const r = await speakLines(deps(), await (await claimed())(), "en", v.choice, ["One line."], rejecting(1));
    expect(v.calls.length).toBe(2);
    expect(v.calls[0]!.seed).toBeUndefined();
    expect(v.calls[1]!.seed).toEqual(expect.any(Number));
    expect([r.rows.length, r.bad, await saved()]).toEqual([1, [], 1]);
  });

  it("stops at maxTakes, saves nothing, and still tries the other lines", async () => {
    const v = voice();
    const check: LineCheck = { maxTakes: 3, reject: async (_f, i) => (i === 0 ? "wrong words" : null) };
    const r = await speakLines(deps(), await (await claimed())(), "en", v.choice, ["Bad line.", "Good line."], check);
    expect(v.calls.map((c) => c.text)).toEqual(["Bad line.", "Bad line.", "Bad line.", "Good line."]);
    expect(new Set(v.calls.slice(0, 3).map((c) => c.seed)).size).toBe(3);
    expect([r.bad, r.rows.length, await saved()]).toEqual([[{ index: 0, reason: "wrong words" }], 1, 1]);
  });

  it("with one take allowed (a paid voice) it never retakes, and reports what was paid", async () => {
    const v = voice(1000);
    const paid: number[] = [];
    const r = await speakLines(deps(), await (await claimed())(), "en", v.choice, ["One line."], rejecting(9, 1, { paid: async (m) => void paid.push(m) }));
    expect([v.calls.length, r.madeMicroUsd, paid, r.rows.length, r.bad.length, await saved()]).toEqual([1, 1000, [1000], 0, 1, 1]);
  });

  it("a paid take that failed is never bought again for the same words", async () => {
    const v = voice(1000);
    await speakLines(deps(), await (await claimed())(), "en", v.choice, ["One line."], rejecting(9, 1));
    const again = await speakLines(deps(), await (await claimed())(), "en", v.choice, ["One line."], rejecting(9, 1));
    expect([v.calls.length, again.madeMicroUsd, again.bad.length]).toEqual([1, 0, 1]);
    // heard right the second time (speech-to-text misheard before): the saved audio is used, still without paying
    const ok = await speakLines(deps(), await (await claimed())(), "en", v.choice, ["One line."], rejecting(0, 1));
    expect([v.calls.length, ok.rows.length]).toEqual([1, 1]);
  });

  it("a paid take survives speech-to-text failing right after it was made", async () => {
    const v = voice(1000);
    const down: LineCheck = { maxTakes: 1, reject: async () => { throw new Error("speech-to-text is down"); } };
    await expect(speakLines(deps(), await (await claimed())(), "en", v.choice, ["One line."], down)).rejects.toThrow("speech-to-text is down");
    const next = await speakLines(deps(), await (await claimed())(), "en", v.choice, ["One line."], rejecting(0, 1));
    expect([v.calls.length, next.rows.length, next.madeMicroUsd]).toEqual([1, 1, 0]);
  });

  it("never buys a saved paid line again by itself: it is reported, kept, and nothing is called", async () => {
    const v = voice(1000);
    await speakLines(deps(), await (await claimed())(), "en", v.choice, ["One line."]);
    v.calls.length = 0;
    const paid: number[] = [];
    const r = await speakLines(deps(), await (await claimed())(), "en", v.choice, ["One line."], rejecting(9, 1, { paid: async (m) => void paid.push(m) }));
    expect([v.calls.length, r.madeMicroUsd, paid, r.bad, r.rows.length, await saved()]).toEqual([0, 0, [], [{ index: 0, reason: "wrong words" }], 0, 1]);
  });

  it("checks a saved line too: a bad one is dropped and made again", async () => {
    const v = voice();
    await speakLines(deps(), await (await claimed())(), "en", v.choice, ["One line."]);
    const r = await speakLines(deps(), await (await claimed())(), "en", v.choice, ["One line."], rejecting(1));
    expect([v.calls.length, r.rows.length, await saved()]).toEqual([2, 1, 1]);
  });

  it("a restarted run replays the right take for each line and pays for nothing again", async () => {
    const v = voice();
    const context = await claimed();
    const first = await speakLines(deps(), await context(), "en", v.choice, ["First line here.", "Second."], rejecting(1));
    v.calls.length = 0;
    // the restart finds both good lines saved
    const again = await speakLines(deps(), await context(), "en", v.choice, ["First line here.", "Second."], rejecting(0));
    expect(v.calls.length).toBe(0);
    expect(again.rows.map((r) => r.sha256)).toEqual(first.rows.map((r) => r.sha256));
    expect(readFileSync(path.join(root, again.rows[1]!.filePath)).length).toBeGreaterThan(44);
  });

  it("a restart after a rejected take counts the vanished free take as failed and goes on", async () => {
    const v = voice();
    const context = await claimed();
    let first = true;
    // the first attempt dies while checking take 2 (take 1 was rejected and its audio removed)
    await expect(speakLines(deps(), await context(), "en", v.choice, ["One line."], { maxTakes: 3, reject: async () => { if (first) return (first = false), "wrong words"; throw new Error("speech-to-text is down"); } })).rejects.toThrow("speech-to-text is down");
    await db.pool.query("delete from voice_lines");
    const seen: string[] = [];
    const r = await speakLines(deps(), await context(), "en", v.choice, ["One line."], { maxTakes: 3, reject: async (f) => (seen.push(f), null) });
    expect([r.rows.length, r.bad]).toEqual([1, []]);
  });
});
