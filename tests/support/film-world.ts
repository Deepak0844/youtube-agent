import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, expect } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { createStageContext, type StageContext } from "@/server/core/stage-handler";
import { BUDGET_DEFAULTS } from "@/server/core/settings-registry";
import { approvalReaders } from "@/server/db/approval-readers";
import { approveGate, liveGateHash, sendBack } from "@/server/db/approvals";
import { startFilm } from "@/server/db/film-create";
import { loadFilm } from "@/server/db/films";
import { createPgPaidCallPorts } from "@/server/db/paid-call-adapter";
import { advanceVideo, readNextAction } from "@/server/db/pipeline";
import { setSetting } from "@/server/db/settings";
import { claimStage, commitStage, failStage, getStage } from "@/server/db/stages";
import type { FilmStyle } from "@/server/core/film-form";
import type { MangoRequest } from "@/server/mango/jobs";
import type { VoiceProvider } from "@/server/providers/voice";
import { runChild } from "@/server/render/child";
import { scanVideo } from "@/server/render/qa-scan";
import { withAttempt } from "@/worker/stages/attempt";
import type { StageDeps } from "@/worker/stages/deps";
import { filmDraftAttempt, filmRenderAttempt, type FilmStageDeps } from "@/worker/stages/film";
import { qaAttempt } from "@/worker/stages/qa";
import { seoAttempt } from "@/worker/stages/seo";
import { thumbnailAttempt } from "@/worker/stages/thumbnail";
import { withTestDb, type TestDb } from "./db";

// The world of a film rehearsal: a film from the New video form onwards, through the app's own steps. Real: form code,
// database, pipeline, approvals, engine runner, voice checks, sound joining checks, the film's render checks and the
// studio's final Check on a real video file. Stand-ins: the AI, the voice, the speech-to-text and the drawing. No paid call.

const SEO_ANSWER = {
  keyword: "microwave heating",
  titles: [{ text: "Microwave heating: no flame at all" }, { text: "Why waves heat the water inside" }, { text: "The water inside does the work" }],
  intro: "Microwave heating, in plain words.\nSee what the waves do to water.",
  summary: "No flame here. The waves heat the water inside.",
  hashtags: ["#science"],
  tags: ["microwave heating", "microwave oven", "how microwaves work", "water heating", "kitchen science", "science explained", "physics basics", "no flame cooking"],
  pinned_comment: "What should we explain next?",
  instagram: { title: "Microwave heating needs no flame at all", caption: "Microwave heating, in plain words. The waves heat the water inside.", hashtags: ["#microwaveheating", "#kitchenscience", "#physics"], alt_text: "Microwave heating shown as waves warming water in a cup" },
};

export type Size = "1080x1920" | "1920x1080";

const FAKE = path.resolve("tests/fixtures/fake-film-claude.mjs");
export const LINES = [{ id: "n01", text: "No flame here at all." }, { id: "n02", text: "The waves heat the water inside." }];
export const PLAN = { write: { "film/FACTS.md": "- Waves heat water | sourced | https://a.example/x | a maker says so", "film/TREATMENT.md": "# Treatment", "film/lines.json": JSON.stringify(LINES) } };
export const BUILD = { write: { "film/index.html": "<p>film</p>", "film/mix.py": "x", "film/cues.json": JSON.stringify(LINES.map((l, i) => ({ t0: i * 3, t1: i * 3 + 3, text: l.text }))), "film/CREDITS": "drawn in code" } };

export let db: TestDb;
export let root: string;
const masters = {} as Record<Size, string>;
/** The hooks every film test file needs. */
export function filmWorldHooks(): void {
beforeAll(async () => {
  db = await withTestDb();
  // real 31 s films at 24 frames a second, mixed to about -14 LUFS, made once and copied by the stand-in renderer
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "mmaster-")));
  for (const size of ["1080x1920", "1920x1080"] as const) {
    masters[size] = path.join(dir, `master-${size}.mp4`);
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc2=s=${size}:r=24:d=31`, "-f", "lavfi", "-i", "sine=f=300:r=48000:d=31", "-af", "loudnorm=I=-14:TP=-2", "-ar", "48000", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-t", "31", masters[size]]);
  }
}, 300_000);
afterAll(async () => {
  rmSync(path.dirname(masters["1080x1920"]), { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
  for (const [scope, cap] of Object.entries(BUDGET_DEFAULTS)) await db.pool.query("insert into budgets (scope, cap_micro_usd) values ($1, $2)", [scope, cap]);
  await setSetting(db.pool, "engine.enabled", true, { actor: "session" });
  if (root) rmSync(root, { recursive: true, force: true });
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "mrehearse-")));
});
}

export type Action = { write?: Record<string, string>; then?: "ok" | "limit" | "hang" | "spend" };

export async function world(plan: Action[], size: Size = "1080x1920", style?: FilmStyle) {
  const bin = path.join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "plan.json"), JSON.stringify(plan));
  const sid = crypto.randomUUID();
  await db.pool.query("insert into sessions (id, token_hash, expires_at, absolute_expires_at) values ($1, $2, clock_timestamp() + interval '1 hour', clock_timestamp() + interval '7 days')", [sid, `t-${sid}`]);
  const owner = { kind: "session" as const, sessionId: sid };

  // What the stand-in listener hears: the line just spoken, and the whole narration once the film is mixed.
  let heard = "";
  let takes = 0;
  const voice = {
    quote: () => 0,
    async synthesise(c: StageContext, a: { text: string }) {
      heard = a.text;
      const audioPath = path.join(c.attemptDir, `take-${++takes}.wav`);
      execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=f=${200 + takes}:d=2`, "-ar", "24000", "-ac", "1", audioPath]);
      return { audioPath, priceMicroUsd: 0, wordTimings: null, timingsKind: "none" };
    },
  } as unknown as VoiceProvider;
  // Titles and the thumbnail card: a stand-in model and a stand-in card renderer (the real card needs the render container).
  const makeLlm = () => ({ agent: async () => ({ text: JSON.stringify(SEO_ANSWER) }) });
  const thumbnails = { async draw(c: StageContext, a: { outFile: string }) {
    const outPath = path.join(c.attemptDir, a.outFile);
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=teal:s=1280x720", "-frames:v", "1", outPath]);
    return { outPath, image: "stand-in" };
  } };
  const stage = { db: db.pool, root, makeLlm, thumbnails, voiceFor: async () => ({ providerId: "stand-in", voice: "v", provider: voice }), mix: { runChild: (s: Parameters<typeof runChild>[0]) => runChild(s), audioRoot: "" }, qaScan: scanVideo } as unknown as StageDeps;
  const filmDirOf = (id: string) => path.join(root, "videos", id, "mango");
  let attemptDir = "";
  const renderer: NonNullable<FilmStageDeps["renderer"]> = {
    async run(_c, req: MangoRequest) {
      const film = filmDirOf(req.videoId);
      expect(existsSync(path.join(film, "index.html"))).toBe(true);
      if (req.job.kind === "events") {
        writeFileSync(path.join(film, "events.json"), JSON.stringify({ dur: 31, ev: [] }));
        return { where: "cpu", files: ["events.json"], code: 0, lines: [] };
      }
      if (req.job.kind === "stills") {
        mkdirSync(path.join(film, "stills"), { recursive: true });
        const files = req.job.times.map((t) => (execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=teal:s=${size}`, "-frames:v", "1", path.join(film, "stills", `t_${t}.jpg`)]), `stills/t_${t}.jpg`));
        return { where: "cpu", files, code: 0, lines: [] };
      }
      if (req.job.kind === "video") writeFileSync(path.join(film, "video.mp4"), "frames");
      return { where: "cpu", files: [], code: 0, lines: [] };
    },
    async finish() {
      const finalPath = path.join(attemptDir, "mixed.mp4");
      copyFileSync(masters[size], finalPath);
      heard = LINES.map((l) => l.text).join(" ");
      return { finalPath, mixPath: finalPath };
    },
  };
  const deps: FilmStageDeps = {
    db: db.pool, root, stage, renderer,
    transcriber: { transcribe: async () => heard.split(" ").map((word, i) => ({ word, startS: i * 0.2, endS: i * 0.2 + 0.2 })) },
    engine: { root: path.join(root, "engine"), command: { cmd: process.execPath, prefix: [FAKE, bin] }, killGraceMs: 200 },
  };
  const fin = { db: db.pool, root };
  const handlers = { draft: withAttempt(fin, filmDraftAttempt(deps)), render: withAttempt(fin, filmRenderAttempt(deps)), qa: withAttempt(fin, qaAttempt(stage)), seo: withAttempt(fin, seoAttempt(stage)), thumbnail: withAttempt(fin, thumbnailAttempt(stage)) };
  const queue = { async enqueue(id: string) { return `job.${id}`; } };

  const started = await startFilm(db.pool, queue, owner, { topic: "How a microwave heats food", size, seconds: [30, 60], lang: "en", channelId: null, requestId: crypto.randomUUID(), ...(style && { style }) }, { voiceProblem: async () => null });
  if (!started.ok) throw new Error(started.message);
  const videoId = started.videoId;

  /** Does what the worker does with the one queued stage of the video, and says which stage it was. */
  async function work(): Promise<string> {
    await advanceVideo(db.pool, queue, videoId, approvalReaders);
    const q = (await db.pool.query<{ id: string }>("select id from stage_runs where video_id = $1 and status = 'queued'", [videoId])).rows;
    expect(q).toHaveLength(1);
    const row = (await getStage(db.pool, q[0]!.id))!;
    const claim = (await claimStage(db.pool, { id: row.id, inputHash: row.inputHash, workerId: "w1", ttlMs: 600_000 }))!;
    const ctx = createStageContext({ stage: { id: row.id, name: row.name, inputHash: row.inputHash, videoId }, claim, config: buildEngineConfig(new Map<string, unknown>([["engine.enabled", true]])), signal: new AbortController().signal, paid: createPgPaidCallPorts(db.pool) }).ctx;
    try {
      // the handler makes its attempt folder before the stand-in renderer writes into it
      const handler = handlers[row.name as keyof typeof handlers];
      const watched = new Proxy(ctx, { set: (t, k, v) => { if (k === "attemptDir") attemptDir = v as string; return Reflect.set(t, k, v); } });
      await commitStage(db.pool, claim, await handler(watched));
      return row.name;
    } catch (e) {
      await failStage(db.pool, claim, e instanceof Error ? e.message : "failed");
      throw e;
    }
  }
  const gate = async () => {
    await advanceVideo(db.pool, queue, videoId, approvalReaders);
    const next = await readNextAction(db.pool, videoId, approvalReaders);
    return next?.kind === "wait_gate" ? next.gate : next?.kind;
  };
  const decide = async (g: "script" | "video", note?: string) => {
    expect(await gate()).toBe(g);
    const live = (await liveGateHash(db.pool, videoId, g))!;
    const a = { videoId, gate: g, seenHash: live.hash, actor: owner };
    const r = note ? await sendBack(db.pool, { ...a, note }) : await approveGate(db.pool, a);
    expect(r).toMatchObject({ ok: true });
  };
  const runs = (): Array<{ args: string[]; prompt: string; inputs: Record<string, string> }> => readFileSync(path.join(bin, "log.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { videoId, owner, queue, stage, work, gate, decide, runs, film: async () => (await loadFilm(db.pool, videoId))! };
}

