import { execFileSync, spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttp, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as voiceGet, POST as voicePost } from "@/app/api/lemo/voice/route";
import { IMPLEMENTED_GATES } from "@/server/core/approvals";
import { buildEngineConfig } from "@/server/core/engine-config";
import type { GateId } from "@/server/core/gates";
import { LEMO_DEFAULTS } from "@/server/core/lemo";
import { createStageContext } from "@/server/core/stage-handler";
import { approvalState, approveGate, liveGateHash } from "@/server/db/approvals";
import { createLemoVideo } from "@/server/db/lemo-films";
import { requestLemoImport } from "@/server/db/lemo-requests";
import { startLemoSession } from "@/server/db/lemo-session";
import { createPgPaidCallPorts } from "@/server/db/paid-call-adapter";
import { advanceVideo, readNextAction, type PipelineReaders } from "@/server/db/pipeline";
import { approvedScript } from "@/server/db/stage-content";
import { claimStage } from "@/server/db/stages";
import { createLemoHelper } from "@/server/providers/lemo-helper";
import { createFakeVoice } from "@/server/providers/voice/fake";
import { runChild } from "@/server/render/child";
import { withAttempt, type AttemptHandler } from "@/worker/stages/attempt";
import type { StageDeps } from "@/worker/stages/deps";
import { lemoImportAttempt } from "@/worker/stages/lemo-import";
import { lemoVoiceAttempt } from "@/worker/stages/lemo-voice";
import { qaAttempt } from "@/worker/stages/qa";
import { withTestDb, type TestDb } from "../support/db";

// The whole lemo route with the real helper code and the real app steps. Only two things are stand-ins: a shell script plays Claude Code
// (it asks for voice with ./lemo-voice and writes out/final.mp4, as lemo would) and the voice is the fake one.
let db: TestDb;
let tmp: string;
let root: string;
let films: string;
let app: Server;
let helper: Server;
let helperUrl: string;
let appUrl: string;
const config = buildEngineConfig(new Map());
const readers: PipelineReaders = {
  async approvedGates(_c, videoId) {
    const out = new Set<GateId>();
    for (const g of IMPLEMENTED_GATES) if ((await approvalState(db.pool, videoId, g)).approved) out.add(g);
    return out;
  },
  feedback: async () => null,
};
const queue = { enqueue: async (id: string) => id };

const listen = (s: Server) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as AddressInfo).port)));

beforeAll(async () => {
  db = await withTestDb();
  (globalThis as Record<symbol, unknown>)[Symbol.for("ytstudio.pool")] = db.pool;
  tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "lemo-route-")));
  root = path.join(tmp, "data");
  films = path.join(tmp, "films");
  mkdirSync(root);
  mkdirSync(path.join(films, ".lemo-opuscar", "styles", "whiteboard"), { recursive: true });
  writeFileSync(path.join(films, ".lemo-opuscar", "styles", "whiteboard", "style.json"), JSON.stringify({ slug: "whiteboard", en: "Whiteboard Explainer", category_en: "Sketch" }));
  writeFileSync(path.join(tmp, "font.ttf"), "font");
  process.env.LEMO_FILMS_ROOT = films;
  writeFileSync(path.join(tmp, "claude"), `#!/bin/sh
set -e
printf '[{"id":"s1","text":"A fridge moves heat outside."},{"id":"s2","text":"That keeps the food cold."}]' > lines.json
./lemo-voice lines.json voice
test -f voice/s1.wav && test -f voice/dur.json
ffmpeg -hide_banner -loglevel error -y -f lavfi -i testsrc2=size=1080x1920:rate=24:duration=6 -f lavfi -i sine=frequency=440:duration=6 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -shortest out/final.mp4
echo FILM-READY
`);
  chmodSync(path.join(tmp, "claude"), 0o700);

  // The app's voice endpoint on a real port, so ./lemo-voice reaches the real route.
  app = createHttp(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    const request = new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(req.method === "POST" ? { body: Buffer.concat(parts).toString() } : {}) });
    const r = await (req.method === "POST" ? voicePost(request) : voiceGet(request));
    res.writeHead(r.status, { "content-type": "application/json" });
    res.end(await r.text());
  });
  appUrl = `http://127.0.0.1:${await listen(app)}`;

  const sessionsModule = "../../helper/session.mjs";
  const serverModule = "../../helper/server.mjs";
  const { createSessions } = await import(sessionsModule);
  const { createServer } = await import(serverModule);
  // A plain child process stands in for the pseudo-terminal (node-pty is installed only in helper/ on the Mac).
  const spawnPty = (cmd: string, args: string[], o: { cwd: string; env: Record<string, string> }) => {
    const child = spawn(cmd, args, { cwd: o.cwd, env: { ...o.env, LEMO_VOICE_POLL_MS: "100" } as unknown as NodeJS.ProcessEnv });
    return {
      onData: (f: (s: string) => void) => (child.stdout.on("data", (d) => f(String(d))), child.stderr.on("data", (d) => f(String(d)))),
      onExit: (f: (e: { exitCode: number }) => void) => child.on("close", (code) => f({ exitCode: code ?? 1 })),
      write: () => {},
      resize: () => {},
      kill: () => child.kill(),
    };
  };
  const sessions = createSessions({ config: { filmsRoot: films, claudePath: path.join(tmp, "claude"), libDir: path.join(films, ".lemo-opuscar"), projectsDir: tmp, path: `${path.dirname(process.execPath)}:${process.env.PATH}`, fontFile: path.join(tmp, "font.ttf") }, spawnPty, readCost: async () => ({ usd: 1, unknownModel: null }), tickMs: 50 });
  helper = createServer({ sessions, secret: "sek", health: async () => ({ ok: true, claudeVersion: "x", lemoCommit: "y", missingTools: [] }) });
  helperUrl = `http://127.0.0.1:${await listen(helper)}`;
  await db.pool.query("insert into budgets (scope, cap_micro_usd) values ('video:lemo', 5000000), ('day', 15000000), ('month', 100000000) on conflict (scope) do nothing");
});
afterAll(async () => {
  for (const s of [app, helper]) {
    s?.closeAllConnections();
    s?.close();
  }
  rmSync(tmp, { recursive: true, force: true });
  await db?.stop();
});

const fake = createFakeVoice({ priceMicroUsd: 0 }); // like VoiceStudio, the default: free
const deps = (): StageDeps => ({
  db: db.pool, root, mix: { runChild: (s) => runChild(s, {}), audioRoot: path.join(root, "audio") },
  voiceFor: async (a) => ({ provider: fake.forScopes(a.budgetScopes), providerId: "fake", voice: "fake" }),
} as StageDeps);

/** Plays the worker for the oldest queued run of this video; true when there was one. */
async function workOne(videoId: string): Promise<boolean> {
  const run = (await db.pool.query<{ id: string; name: "lemo_voice" | "lemo_import" | "qa"; input_hash: string }>("select id, name, input_hash from stage_runs where video_id = $1 and status = 'queued' order by created_at limit 1", [videoId])).rows[0];
  if (!run) return false;
  const claim = (await claimStage(db.pool, { id: run.id, inputHash: run.input_hash, workerId: "t", ttlMs: 600_000 }))!;
  const ctx = createStageContext({ stage: { id: run.id, videoId, name: run.name, inputHash: run.input_hash }, claim, config, signal: new AbortController().signal, paid: createPgPaidCallPorts(db.pool) }).ctx;
  const attempt: AttemptHandler = run.name === "lemo_voice" ? lemoVoiceAttempt(deps(), { helper: null, check: async () => ({ problem: null, warning: null }) }) : run.name === "lemo_import" ? lemoImportAttempt(deps()) : qaAttempt(deps());
  const result = await withAttempt({ db: db.pool, root }, attempt)(ctx);
  await db.pool.query("update stage_runs set status = 'succeeded', result = $2 where id = $1", [run.id, JSON.stringify(result)]);
  return true;
}

async function approve(videoId: string, gate: "script" | "video") {
  const r = await approveGate(db.pool, { videoId, gate, actor: { kind: "session", sessionId: "11111111-1111-4111-8111-111111111111" }, seenHash: (await liveGateHash(db.pool, videoId, gate))!.hash });
  expect(r.ok ? "" : r.reason).toBe("");
}

describe("a lemo film from form to video gate", () => {
  it("start, voice, film, bring in, approve, check", async () => {
    const id = await createLemoVideo(db.pool, { topic: "How a fridge keeps cold", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "Demo Voice" } });
    const client = createLemoHelper({ url: helperUrl, token: "sek" });
    expect(await startLemoSession(db.pool, client, id, { resume: false, appUrl })).toEqual({ ok: true });

    const until = Date.now() + 60_000;
    while ((await client.state(id))?.status === "running" && Date.now() < until) {
      if (!(await workOne(id))) await new Promise((r) => setTimeout(r, 100));
    }
    expect(await client.state(id)).toMatchObject({ status: "exited", exitCode: 0 });

    const done = await requestLemoImport(db.pool, queue, id);
    expect(done.ok).toBe(true);
    await workOne(id);
    await approve(id, "script");
    expect(await approvedScript(db.pool, id)).toMatchObject({ ok: true, script: { narration: "A fridge moves heat outside. That keeps the food cold." } });
    await advanceVideo(db.pool, queue, id, readers);
    expect(await workOne(id)).toBe(true); // the check
    expect(await readNextAction(db.pool, id, readers)).toEqual({ kind: "wait_gate", gate: "video" });
    const seconds = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path.join(root, "videos", id, "final.mp4")]).toString());
    expect(seconds).toBeGreaterThan(5);
  }, 90_000);
});
