// Draws the 3D kit's demo film with the helper's own jobs: real Blender, real sandbox. Mac only.
//   npm run blender:demo               everything, ending in a video
//   npm run blender:demo -- --stills   only the description, the same-frame check and eight still pictures
// Output: .data/blender-demo/videos/<id>/mango/
import { copyFileSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { drawCaptions } from "../helper/blender/captions";
import { LIMITS, runBlenderJob, type BlenderDeps } from "../helper/blender/jobs";
import { BLENDER, RULES, sandboxCommand } from "../helper/blender/sandbox";
import { selfTest } from "../helper/blender/selftest";
import { BATCH_FRAMES, blenderRequestSchema, type BlenderJob } from "../src/server/mango/blender-jobs";

const ID = "00000000-0000-7000-8000-000000000003";
const DEMO = "engine-kit/blender/demo";
const TIMES = [1.5, 5.5, 9.2, 12.4, 13.8, 15.4, 17.2, 19.4];

async function main() {
  const check = await selfTest();
  if (!check.ok) throw new Error(`the sandbox self-test failed: ${check.failures.join("; ")}`);
  console.log("sandbox self-test: all refused");
  mkdirSync(".data/blender-demo", { recursive: true });
  const film = path.join(realpathSync(".data/blender-demo"), "videos", ID, "mango");
  rmSync(path.dirname(film), { recursive: true, force: true });
  mkdirSync(path.join(film, "voice"), { recursive: true });
  for (const f of ["film.py", "mix.py", "lines.json", "voice/dur.json", "voice/words.json"]) copyFileSync(path.join(DEMO, f), path.join(film, f));
  const deps: BlenderDeps = {
    command: (box, script, args) => sandboxCommand({ blender: BLENDER, rules: RULES, box, script, args }),
    kitDir: path.resolve("engine-kit/blender/kit"),
    worldDir: path.resolve("engine-kit/cartoon-world"),
    limits: LIMITS,
    captions: (texts, out) => drawCaptions(path.resolve("engine-kit/mango"), texts, out),
  };
  const run = async (job: BlenderJob, quiet = false) => {
    blenderRequestSchema.parse({ videoId: ID, size: "1080x1920", job });
    const t = Date.now();
    const lines: string[] = [];
    const r = await runBlenderJob(deps, film, job, { signal: new AbortController().signal, onLine: (l) => lines.push(l) });
    const told = lines.filter((l) => /^(FILM ERROR|SAME|BAD)/.test(l));
    if (!quiet || r.code !== 0) console.log(`${job.kind}: ${((Date.now() - t) / 1000).toFixed(1)} s ${told.join(" | ")}`);
    if (r.code !== 0 || r.timedOut || lines.some((l) => l.startsWith("BAD"))) throw new Error(`${job.kind} failed: ${r.error ?? lines.slice(-8).join("\n")}`);
  };
  await run({ kind: "b_meta" });
  await run({ kind: "b_same", times: [2, 12.6, 17] });
  await run({ kind: "b_stills", times: TIMES });
  if (process.argv.includes("--stills")) return console.log(`stills: ${film}/stills`);
  const total = 20 * 24;
  const started = Date.now();
  for (let from = 1; from <= total; from += BATCH_FRAMES) await run({ kind: "b_frames", from, to: Math.min(from + BATCH_FRAMES - 1, total), total }, true);
  console.log(`${total} frames in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  await run({ kind: "b_encode", total });
  await run({ kind: "b_clean" }, true);
  console.log(`video: ${film}/video.mp4`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
