import { randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import type { ContainerRunner } from "@/server/providers/renderer/container-runner";
import { realDir } from "@/server/providers/renderer/run-container";
import { NAME_PREFIX, renderConfig } from "@/server/render/render-job";
import { copyRegular, MAX_VIDEO_BYTES } from "@/server/storage/regular-file";

// SECURITY CONTROL: the film's sound script is code a model writes. It sees a staged copy of its own film (plain files
// only), runs in the sound container, and only two named files come back.

const INPUT_EXT = new Set([".py", ".json", ".wav", ".mp3", ".flac", ".txt"]);
const MAX_INPUT_BYTES = 200 * 1024 * 1024;

async function stage(from: string, to: string, left: { files: number }): Promise<void> {
  for (const e of await readdir(from, { withFileTypes: true })) {
    const src = path.join(from, e.name);
    if (e.isSymbolicLink()) throw new KnownFailure("The film folder holds a link, which is not allowed.");
    if (e.isDirectory()) {
      if (e.name === "voice" || e.name === "assets") {
        await mkdir(path.join(to, e.name), { mode: 0o755 });
        await chmod(path.join(to, e.name), 0o755);
        await stage(src, path.join(to, e.name), left);
      }
    } else if (e.isFile() && INPUT_EXT.has(path.extname(e.name).toLowerCase())) {
      if (--left.files < 0) throw new KnownFailure("The film folder holds too many files.");
      await copyRegular(src, path.join(to, e.name), MAX_INPUT_BYTES);
      await chmod(path.join(to, e.name), 0o644);
    }
  }
}

/** Mixes the film's sound and joins it to `<filmDir>/video.mp4`. Returns the two files, copied into the attempt folder. */
export async function mixAndJoin(
  ctx: StageContext,
  a: { runner: ContainerRunner; filmDir: string; fps: 24 | 30; grain: number; workerId?: string },
): Promise<{ finalPath: string; mixPath: string }> {
  await realDir(a.filmDir, "film");
  for (const need of ["mix.py", "events.json", "video.mp4"]) {
    if (!(await lstat(path.join(a.filmDir, need)).catch(() => null))?.isFile()) throw new KnownFailure(`The film has no ${need}.`);
  }
  const tag = randomBytes(4).toString("hex"); // new folder names every time (see renderer.ts)
  const inDir = path.join(ctx.attemptDir, `sound-in-${tag}`);
  const outDir = path.join(ctx.attemptDir, `sound-out-${tag}`);
  const cleanup = () => Promise.all([inDir, outDir].map((d) => rm(d, { recursive: true, force: true }))).catch(() => undefined);
  await cleanup();
  try {
    await mkdir(inDir, { mode: 0o755 });
    await chmod(inDir, 0o755);
    await mkdir(outDir, { mode: 0o700 });
    await chmod(outDir, 0o777); // the container runs as uid 10001; this folder holds nothing else
    await stage(a.filmDir, inDir, { files: 500 });
    await copyRegular(path.join(a.filmDir, "video.mp4"), path.join(inDir, "video.mp4"), MAX_VIDEO_BYTES);
    await chmod(path.join(inDir, "video.mp4"), 0o644);
    const name = `${NAME_PREFIX}${ctx.claim.stageRunId.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 36)}-${randomBytes(4).toString("hex")}`;
    const lim = ctx.config.render;
    const { r, tail } = await a.runner.run(ctx, {
      kind: "mango-sound", name, inDir, outDir, sound: { fps: a.fps, grain: a.grain },
      config: renderConfig(lim), ...(a.workerId !== undefined && { worker: a.workerId }),
    });
    if (r.aborted) throw ctx.signal.reason ?? new Error("sound aborted");
    if (r.timedOut) throw new KnownFailure("The sound step took too long and was stopped.");
    if (r.truncated) throw new KnownFailure("The sound step printed too much output and was stopped.");
    if (r.code !== 0) throw new KnownFailure(`The sound step failed (exit ${r.code ?? r.signal}). Last lines: ${tail.slice(-3).join(" | ")}`.slice(0, 600));
    const take = async (file: string, max: number) => {
      const to = path.join(ctx.attemptDir, file);
      await rm(to, { force: true });
      await copyRegular(path.join(outDir, file), to, max).catch(() => {
        throw new KnownFailure(`The sound step made no usable ${file}.`);
      });
      return to;
    };
    return { finalPath: await take("final.mp4", MAX_VIDEO_BYTES), mixPath: await take("mix.wav", MAX_INPUT_BYTES) };
  } finally {
    await cleanup();
  }
}
