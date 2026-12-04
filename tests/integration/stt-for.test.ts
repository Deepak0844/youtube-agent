import { randomBytes } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createStageContext, type PaidStep, type StageContext } from "@/server/core/stage-handler";
import { uuidv7 } from "@/server/core/ids";
import { BudgetRefusedError } from "@/server/core/paid-call";
import { makeKeyring } from "@/server/core/vault-crypto";
import { createPgPaidCallPorts } from "@/server/db/paid-call-adapter";
import { setSetting } from "@/server/db/settings";
import { getBudget } from "@/server/db/spend";
import { claimStage, insertQueuedStage } from "@/server/db/stages";
import { putSecret } from "@/server/db/vault";
import { createTranscriberFor } from "@/worker/stages/stt-for";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
let root: string;
beforeAll(async () => { db = await withTestDb(); root = realpathSync(mkdtempSync(path.join(tmpdir(), "stt-"))); }, 120_000);
afterAll(async () => { await db?.stop(); rmSync(root, { recursive: true, force: true }); });
beforeEach(async () => { await db.reset(); rmSync(path.join(root, "stt-cache"), { recursive: true, force: true }); });

/** `seconds` of silence as a 16 kHz mono 16-bit WAV. */
function wav(seconds: number): Uint8Array {
  const data = Math.round(seconds * 32_000);
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0); b.writeUInt32LE(36 + data, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16_000, 24); b.writeUInt32LE(32_000, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(data, 40);
  return b;
}

const ring = makeKeyring(randomBytes(32).toString("base64"));
let sent: number;
const heard = { words: [{ text: "one", type: "word", start: 0, end: 0.4 }] };
const fetchFn = async () => { sent++; return Response.json(heard); };
let steps: PaidStep[];
const ctx = { paid: async (s: PaidStep, call: (k: string, sig: AbortSignal) => Promise<{ result: unknown }>) => { steps.push(s); return (await call("k", new AbortController().signal)).result; } } as unknown as StageContext;
const make = () => createTranscriberFor(db.pool, () => ring, fetchFn)({ ctx, root, budgetScopes: async () => ["video:v1"] });
const hear = async (audio = wav(1)) => (await make()).transcribe(audio, "en", new AbortController().signal);
const saveKey = () => putSecret(db.pool, ring, "provider.elevenlabs.api_key", "a".repeat(32));
const elevenOn = (on: boolean) => db.ownerPool.query("insert into media_providers (id, kind, label, enabled, price) values ('elevenlabs', 'voice', 'ElevenLabs', $1, '{\"unit\":\"per_1k_chars\",\"microUsd\":80000}') on conflict (id) do update set enabled = $1, price = excluded.price", [on]);

describe("which speech-to-text is used", () => {
  beforeEach(() => { sent = 0; steps = []; });

  it("a saved VoiceStudio address wins, and nothing is paid", async () => {
    await setSetting(db.pool, "voice.voicestudio_url", "http://127.0.0.1:3900", { actor: "session" });
    await saveKey();
    await elevenOn(true);
    await expect(make()).resolves.toBeDefined();
    expect(steps).toEqual([]);
  });

  it("neither set up is refused in plain words", async () => {
    await expect(make()).rejects.toThrow(/Speech-to-text is needed/);
  });

  it("a saved key with ElevenLabs switched off is refused before any audio is sent", async () => {
    await saveKey();
    await elevenOn(false);
    await expect(make()).rejects.toThrow(/Speech-to-text is needed/);
    expect(sent).toBe(0);
  });

  it("ElevenLabs is recorded as a paid call, by audio length, against the budgets", async () => {
    await saveKey();
    await elevenOn(true);
    expect(await hear(wav(36))).toEqual([{ word: "one", startS: 0, endS: 0.4 }]);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ reserveMicroUsd: 2200, budgetScopes: ["video:v1"], kind: "paid" });
    expect(steps[0]!.stepIndex).toBeGreaterThanOrEqual(1_000_000);
  });

  it("the same audio is paid for once, and other audio gets its own call key", async () => {
    await saveKey();
    await elevenOn(true);
    await hear(wav(1));
    await hear(wav(1));
    expect(sent).toBe(1);
    await hear(wav(2));
    expect(sent).toBe(2);
    expect([steps[0]!.stepIndex, steps[0]!.toolCallIndex]).not.toEqual([steps[1]!.stepIndex, steps[1]!.toolCallIndex]);
  });

  it("with the real money gate: the spend lands on the budget, and a full cap sends no audio", async () => {
    await saveKey();
    await elevenOn(true);
    const id = await insertQueuedStage(db.pool, { videoId: uuidv7(), name: "script", inputHash: "h" });
    const claim = (await claimStage(db.pool, { id, inputHash: "h", workerId: "w1", ttlMs: 60_000 }))!;
    await db.pool.query("insert into budgets (scope, cap_micro_usd) values ('video:v1', 100)");
    const real = createStageContext({ stage: {} as never, claim, config: { timeoutStageS: 60 } as never, signal: new AbortController().signal, paid: createPgPaidCallPorts(db.pool) }).ctx;
    const stt = await createTranscriberFor(db.pool, () => ring, fetchFn)({ ctx: real, root, budgetScopes: async () => ["video:v1"] });
    await stt.transcribe(wav(1), "en", new AbortController().signal); // 62 micro-USD
    expect((await getBudget(db.pool, "video:v1"))!.spentMicroUsd).toBe(62);
    await expect(stt.transcribe(wav(1.5), "en", new AbortController().signal)).rejects.toBeInstanceOf(BudgetRefusedError);
    expect(sent).toBe(1);
  });
});
