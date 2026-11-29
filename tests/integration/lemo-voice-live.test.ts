import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { LEMO_DEFAULTS } from "@/server/core/lemo";
import { createStageContext } from "@/server/core/stage-handler";
import { createLemoVideo } from "@/server/db/lemo-films";
import { requestLemoVoice } from "@/server/db/lemo-requests";
import { createPgPaidCallPorts } from "@/server/db/paid-call-adapter";
import { claimStage } from "@/server/db/stages";
import { createVoiceStudioStt } from "@/server/providers/stt/voicestudio-stt";
import { createVoiceStudioVoice } from "@/server/providers/voice/voicestudio";
import { runChild, type ChildSpec } from "@/server/render/child";
import { prepareAttempt } from "@/worker/stages/attempt";
import type { StageDeps } from "@/worker/stages/deps";
import { checkLine } from "@/worker/stages/lemo-line-check";
import { lemoVoiceAttempt } from "@/worker/stages/lemo-voice";
import { withTestDb } from "../support/db";

// The whole Lemo voice step against the real VoiceStudio on this Mac, in a throwaway database. Free; takes about a minute a take.
// Run: LEMO_VOICE_LIVE=<lines.json> npx vitest run --project integration lemo-voice-live
// LEMO_LIVE_IMAGE=1 runs ffmpeg inside the app image, whose version is the one the app really uses.
const linesFile = process.env.LEMO_VOICE_LIVE;
const VOICE = process.env.LEMO_LIVE_VOICE ?? "Pallavi short";
const URL_ = process.env.LEMO_LIVE_URL ?? "http://127.0.0.1:3900";

describe.skipIf(!linesFile)("lemo voice, live", () => {
  it("voices and checks every line", async () => {
    const lines = JSON.parse(readFileSync(linesFile!, "utf8")) as Array<{ id: string; text: string; say?: string }>;
    const db = await withTestDb();
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "lemo-live-")));
    process.env.LEMO_FILMS_ROOT = path.join(root, "films");
    try {
      await db.reset();
      await db.pool.query("insert into budgets (scope, cap_micro_usd) values ('video:lemo', 5000000), ('day', 15000000), ('month', 100000000)");
      const id = await createLemoVideo(db.pool, { topic: "live voice check", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: VOICE } });
      mkdirSync(path.join(root, "films", id), { recursive: true });
      const local = { localServices: [new URL(URL_).host], baseUrl: URL_ };
      const run = (s: ChildSpec) =>
        process.env.LEMO_LIVE_IMAGE
          ? runChild({ ...s, command: "docker", args: ["run", "--rm", "--network", "none", "--user", `${process.getuid!()}`, "-v", `${realpathSync(tmpdir())}:${realpathSync(tmpdir())}`, "-w", s.cwd!, "--entrypoint", s.command, "ytstudio-app:dev", ...s.args] })
          : runChild(s, {});
      const deps = { db: db.pool, root, mix: { runChild: run, audioRoot: path.join(root, "audio") }, voiceFor: async (a: { budgetScopes: string[] }) => ({ provider: createVoiceStudioVoice({ ...local, voice: VOICE, budgetScopes: a.budgetScopes }), providerId: "voicestudio", voice: VOICE }) } as unknown as StageDeps;
      const asked = await requestLemoVoice(db.pool, { enqueue: async () => ({}) as never }, id, { lines, out: "voice" });
      if (!asked.ok) throw new Error(asked.message);
      const { input_hash } = (await db.pool.query<{ input_hash: string }>("select input_hash from stage_runs where id = $1", [asked.stageRunId])).rows[0]!;
      const claim = (await claimStage(db.pool, { id: asked.stageRunId, inputHash: input_hash, workerId: "t", ttlMs: 3_600_000 }))!;
      const ctx = createStageContext({ stage: { id: asked.stageRunId, videoId: id, name: "lemo_voice", inputHash: input_hash }, claim, config: buildEngineConfig(new Map()), signal: new AbortController().signal, paid: createPgPaidCallPorts(db.pool) }).ctx;
      await prepareAttempt(ctx, root);

      const takes: Record<string, number> = {};
      const stt = createVoiceStudioStt(local);
      let heard = "";
      const check: typeof checkLine = async (a) => {
        const line = lines.find((l) => (l.say ?? l.text) === a.expected[0])!;
        takes[line.id] = (takes[line.id] ?? 0) + 1;
        const r = await checkLine({ ...a, transcriber: { transcribe: async (...x) => { const w = await stt.transcribe(...x); heard = w.map((v) => v.word.trim()).join(" "); return w; } } });
        process.stdout.write(`${line.id} take ${takes[line.id]}: ${r.problem ?? "ok"} | heard: ${heard}\n`);
        return r;
      };
      await lemoVoiceAttempt(deps, { helper: null, transcriber: async () => stt, check })(ctx);
      for (const l of lines) {
        const file = path.join(root, "films", id, "voice", `${l.id}.wav`);
        const log = spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-i", file, "-af", "ebur128", "-f", "null", "-"], { encoding: "utf8" }).stderr;
        const lufs = Number([...log.matchAll(/^\s+I:\s+(-?[\d.]+) LUFS/gm)].at(-1)?.[1]);
        process.stdout.write(`${l.id} takes ${takes[l.id]} loudness ${lufs}\n`);
        expect(Math.abs(lufs + 16)).toBeLessThan(4);
        if (process.env.LEMO_LIVE_KEEP) execFileSync("cp", [file, path.join(process.env.LEMO_LIVE_KEEP, `${l.id}.wav`)]);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
      await db.stop();
    }
  }, 3_600_000);
});
