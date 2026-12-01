// Makes one 3D test film from a command (3D films, Plan A). Runs inside the worker container, where the studio's Claude
// Code login and voice are; Blender runs on the Mac, through the render helper.
//   npm run blender:film -- --topic "..." [--seconds 60-90] [--lang en|ta] [--notes "..."]
//   npm run blender:film -- --resume <video id>                     continue after a pause or a failure
//   npm run blender:film -- --resume <video id> --approve           approve what is waiting
//   npm run blender:film -- --resume <video id> --send-back "..."   send it back with notes
// It stops for you at the plan and at the test pictures. Files: data/videos/<video id>/mango-out/.
// Making or continuing a film uses your Claude plan.
import path from "node:path";
import { getEngineConfig } from "@/server/db/engine-config";
import { createPool } from "@/server/db/pool";
import { istTime } from "@/server/engine/limit";
import { blenderRenderer } from "@/server/mango/blender-renderer";
import { continueTestFilm, startTestFilm } from "@/server/mango/film-command";
import { helperFromEnv } from "@/server/mango/renderer";
import { selectRunner } from "@/server/providers/renderer/container-runner";
import { runChild } from "@/server/render/child";
import { storageRoot } from "@/server/storage/paths";
import { productionStageDeps } from "@/worker/handlers";

function args(argv: string[]) {
  const out = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]!;
    if (!["--topic", "--seconds", "--lang", "--notes", "--resume", "--approve", "--send-back"].includes(k)) throw new Error(`unknown option ${k}`);
    out.set(k, k === "--approve" ? "yes" : (argv[++i] ?? ""));
  }
  return out;
}

async function main(): Promise<number> {
  const a = args(process.argv.slice(2));
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set: run this inside the worker container (npm run blender:film).");
  const db = createPool(url);
  const root = storageRoot();
  try {
    // Asked first: with the Mac not able to draw, not even a test film is made.
    const runner = selectRunner(process.env, { storageRoot: root, docker: { runChild: (s) => runChild(s) } });
    const why = await blenderRenderer({ root, helper: helperFromEnv(process.env), runner }).ready();
    if (why) throw new Error(why);

    let videoId = a.get("--resume") ?? "";
    if (!videoId) {
      const topic = a.get("--topic")?.trim();
      if (!topic || topic.length > 280) throw new Error('Give --topic "..." (up to 280 characters), or --resume <video id>.');
      const m = /^(30-60|60-90)$/.exec(a.get("--seconds") ?? "60-90");
      if (!m) throw new Error("--seconds is 30-60 or 60-90.");
      const lang = a.get("--lang") ?? "en";
      if (lang !== "en" && lang !== "ta") throw new Error("--lang is en or ta.");
      const [low, high] = m[1]!.split("-").map(Number) as [number, number];
      videoId = await startTestFilm(db, { topic, seconds: [low, high], lang, ...(a.get("--notes") && { notes: a.get("--notes")!.slice(0, 4000) }) });
    }
    console.log(`3D test film ${videoId}`);
    const stop = new AbortController();
    process.once("SIGINT", () => stop.abort(new Error("stopped")));
    const decision = a.has("--approve") ? ({ approve: true } as const) : a.has("--send-back") ? { notes: a.get("--send-back")! } : undefined;
    const { outcome, outDir, report } = await continueTestFilm({
      db, root, videoId, config: await getEngineConfig(db), stage: productionStageDeps(db, {}, root), signal: stop.signal, log: (l) => console.log(`  ${l}`), ...(decision && { decision }),
    });
    console.log(`\n${report}\n`);
    const again = `npm run blender:film -- --resume ${videoId}`;
    const shown = path.join("data", path.relative(root, outDir));
    if (outcome.status === "waiting") {
      console.log(`WAITING FOR YOU: ${outcome.gate === "treatment" ? "the plan and the narration" : "the test pictures"}. Look in ${shown}/review/`);
      console.log(`Approve:    ${again} --approve\nSend back:  ${again} --send-back "what to change"`);
      return 0;
    }
    if (outcome.status === "paused") {
      console.log(`PAUSED: the Claude usage limit. Continue after ${istTime(outcome.until)}:  ${again}`);
      return 0;
    }
    if (outcome.status === "failed") {
      console.log(`STOPPED: ${outcome.message}\nTry again:  ${again}`);
      return 1;
    }
    console.log(outcome.finalPath ? `DONE: ${shown}/final.mp4` : "NO FILM: it could not be rendered.");
    if (outcome.failures.length) console.log(`Checks still failing: ${outcome.failures.join("; ")}`);
    return outcome.finalPath && outcome.failures.length === 0 ? 0 : 1;
  } finally {
    await db.end().catch(() => undefined);
  }
}

main().then((code) => process.exit(code), (e: unknown) => {
  console.error(e instanceof Error ? e.message : "failed");
  process.exit(1);
});
