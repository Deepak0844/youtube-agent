import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { StageContext } from "@/server/core/stage-handler";
import { parseLines, voiceFilm } from "@/server/mango/voice";
import type { VoiceProvider } from "@/server/providers/voice";
import { runChild } from "@/server/render/child";
import type { StageDeps, VoiceChoice } from "@/worker/stages/deps";
import { withTestDb, type TestDb } from "../support/db";

// A film's narration: the app voices each line, checks it by listening, and writes what the film's page and mix read.
// Real database and ffmpeg; the voice and the speech-to-text are stand-ins.
let db: TestDb;
let root: string;
let said: string[];
beforeAll(async () => { db = await withTestDb(); }, 120_000);
afterAll(async () => { rmSync(root, { recursive: true, force: true }); await db?.stop(); });
beforeEach(async () => { await db.reset(); if (root) rmSync(root, { recursive: true, force: true }); root = realpathSync(mkdtempSync(path.join(tmpdir(), "mvoice-"))); said = []; });

const film = () => path.join(root, "videos", "v1", "mango");
const ctx = () => {
  const attemptDir = path.join(root, "videos", "v1", "attempt-1");
  mkdirSync(attemptDir, { recursive: true });
  mkdirSync(film(), { recursive: true });
  let step = 0;
  return { attemptDir, signal: new AbortController().signal, claim: { stageRunId: "01890f3e-1111-7222-8333-123456789abc", fence: 1 }, log: () => undefined, nextStep: () => ++step } as unknown as StageContext;
};
const deps = () => ({ db: db.pool, root, mix: { runChild: (s: Parameters<typeof runChild>[0]) => runChild(s), audioRoot: "" } }) as unknown as StageDeps;
const choice = (price = 0): VoiceChoice => ({
  providerId: "stand-in", voice: "v",
  provider: {
    quote: () => price,
    async synthesise(c: StageContext, a: { text: string }) {
      said.push(a.text);
      const audioPath = path.join(c.attemptDir, `take-${said.length}.wav`);
      execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=f=${200 + said.length}:d=1.5`, "-ar", "24000", "-ac", "1", audioPath]);
      return { audioPath, priceMicroUsd: price, wordTimings: null, timingsKind: "none" };
    },
  } as unknown as VoiceProvider,
});
/** Hears what the line should say, except for the texts it is told to mishear. */
const ears = (lines: Array<{ text: string; say?: string }>, mishear: string[] = []) => {
  let current = "";
  return {
    transcriber: { transcribe: async () => current.split(" ").map((word, i) => ({ word, startS: i * 0.1, endS: i * 0.1 + 0.1 })) },
    onLine: (i: number) => { const l = lines[i]!; current = mishear.includes(l.text) ? "something else entirely" : (l.say ?? l.text); },
  };
};
const LINES = [{ id: "n01", text: "No flame at all here." }, { id: "n02", text: "It runs at 12 cm.", say: "It runs at twelve centimetres." }];

describe("parseLines", () => {
  it("accepts the terminal's lines file and refuses anything else", () => {
    expect(parseLines(JSON.stringify([{ id: "n01", text: "Hi.", asr: "Hi." }]))).toEqual([{ id: "n01", text: "Hi.", asr: "Hi." }]);
    for (const bad of ["x", "{}", "[]", '[{"id":"../a","text":"x"}]', '[{"id":"a","text":""}]', '[{"id":"a","text":"x"},{"id":"a","text":"y"}]', JSON.stringify(Array.from({ length: 61 }, (_, i) => ({ id: `n${i}`, text: "x" }))), JSON.stringify([{ id: "a", text: "x".repeat(301) }])]) {
      expect(() => parseLines(bad), bad.slice(0, 40)).toThrow(/lines\.json/);
    }
  });
});

describe("voiceFilm", () => {
  it("writes a trimmed wav per line, their lengths and word times, speaking `say` when given", async () => {
    const e = ears(LINES);
    const r = await voiceFilm(ctx(), deps(), { lines: LINES, lang: "en", filmDir: film(), choice: choice(), transcriber: e.transcriber, onLine: e.onLine });
    expect(said).toEqual(["No flame at all here.", "It runs at twelve centimetres."]);
    expect(readdirSync(path.join(film(), "voice")).sort()).toEqual(["dur.json", "n01.wav", "n02.wav", "words.json"]);
    const dur = JSON.parse(readFileSync(path.join(film(), "voice", "dur.json"), "utf8"));
    expect(Object.keys(dur)).toEqual(["n01", "n02"]);
    expect(dur.n01).toBeGreaterThan(1);
    expect(r.durations).toEqual(dur);
    expect(r.words.n01![0]).toEqual({ word: "No", startS: 0, endS: 0.1 });
    expect(r.spentMicroUsd).toBe(0);
  }, 120_000);

  it("slows every line by the film's voice pace, word times too, without voicing it again", async () => {
    const speak = (slowerPct?: number) => {
      const e = ears(LINES);
      return voiceFilm(ctx(), deps(), { lines: LINES, lang: "en", filmDir: film(), choice: choice(), transcriber: e.transcriber, onLine: e.onLine, ...(slowerPct && { slowerPct }) });
    };
    const normal = await speak();
    said = [];
    const slow = await speak(20);
    expect(said).toEqual([]); // the saved takes are reused
    expect(slow.durations.n01! / normal.durations.n01!).toBeCloseTo(1.2, 1);
    expect(slow.words.n01![1]).toEqual({ word: "flame", startS: 0.12, endS: 0.24 });
    expect(JSON.parse(readFileSync(path.join(film(), "voice", "dur.json"), "utf8"))).toEqual(slow.durations);
  }, 120_000);

  it("retries a free line three times, then keeps the last take and warns", async () => {
    const e = ears(LINES, ["It runs at 12 cm."]);
    const r = await voiceFilm(ctx(), deps(), { lines: LINES, lang: "en", filmDir: film(), choice: choice(), transcriber: e.transcriber, onLine: e.onLine });
    expect(said.filter((t) => t.includes("twelve"))).toHaveLength(3);
    expect(r.warnings.join(" ")).toMatch(/n02.*kept after every take failed.*wrong words/);
    expect(existsSync(path.join(film(), "voice", "n01.wav"))).toBe(true);
    expect(existsSync(path.join(film(), "voice", "n02.wav"))).toBe(true);
    expect(r.durations["n02"]).toBeGreaterThan(0);
  }, 120_000);

  it("still stops on a line with no words heard", async () => {
    const e = ears(LINES);
    const silent = { transcribe: async () => [] };
    await expect(voiceFilm(ctx(), deps(), { lines: LINES, lang: "en", filmDir: film(), choice: choice(), transcriber: silent, onLine: e.onLine })).rejects.toThrow(/no words were heard.*The other lines are kept|no words were heard/);
  }, 120_000);

  it("does not voice an unchanged line again, and drops lines that are gone", async () => {
    const e = ears(LINES);
    await voiceFilm(ctx(), deps(), { lines: LINES, lang: "en", filmDir: film(), choice: choice(), transcriber: e.transcriber, onLine: e.onLine });
    said = [];
    const one = [LINES[0]!];
    const e2 = ears(one);
    await voiceFilm(ctx(), deps(), { lines: one, lang: "en", filmDir: film(), choice: choice(), transcriber: e2.transcriber, onLine: e2.onLine });
    expect(said).toEqual([]);
    expect(readdirSync(path.join(film(), "voice")).sort()).toEqual(["dur.json", "n01.wav", "words.json"]);
  }, 120_000);
});
