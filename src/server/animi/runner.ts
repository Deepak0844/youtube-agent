import { randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import type { ContainerRunner } from "@/server/providers/renderer/container-runner";
import { realDir } from "@/server/providers/renderer/run-container";
import { NAME_PREFIX, renderConfig } from "@/server/render/render-job";
import { copyRegular } from "@/server/storage/regular-file";
import type { AnimiJob } from "./jobs";

// SECURITY CONTROL: a stop-motion film's compositing script (tools/film.py) is code a model writes. It sees a staged copy of its own
// film folder (plain files only), runs in the sound image under every lock of the render container, and what comes back is copied
// as plain files with size limits. Nothing the container leaves behind is followed or run.

const EXT = new Set([".py", ".json", ".txt", ".md", ".png", ".jpg", ".jpeg", ".wav", ".mp3", ".flac", ".mp4", ".srt", ".ttf", ".otf", ".woff2"]);
/** Never staged, never collected: frames (and the storyboard's) are huge and rebuilt; the review page is not used here. */
const SKIP = new Set(["frames", "board_frames", "review", "node_modules", "__pycache__"]);
/** The only top-level names that come back from the container. */
const BACK: ReadonlySet<string> = new Set(["out", "work", "audio", "prompts", "tools", "sound.json"]);
const MAX_FILE_BYTES = 300 * 1024 * 1024;
const MAX_FILES = 3000;
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;

interface Left { files: number; bytes: number }

/** Copies the allowed plain files of `from` into `to`. A link anywhere is refused; a file of another kind is left out. */
async function copyTree(from: string, to: string, left: Left, dirMode: number, only?: ReadonlySet<string>): Promise<string[]> {
  const done: string[] = [];
  await mkdir(to, { recursive: true, mode: dirMode });
  await chmod(to, dirMode);
  for (const e of await readdir(from, { withFileTypes: true })) {
    const src = path.join(from, e.name);
    if (e.isSymbolicLink()) throw new KnownFailure("The film folder holds a link, which is not allowed.");
    if (only && !only.has(e.name)) continue;
    if (e.isDirectory()) {
      if (SKIP.has(e.name)) continue;
      for (const f of await copyTree(src, path.join(to, e.name), left, dirMode)) done.push(`${e.name}/${f}`);
    } else if (e.isFile() && EXT.has(path.extname(e.name).toLowerCase())) {
      const size = (await lstat(src)).size;
      if (--left.files < 0) throw new KnownFailure("The film folder holds too many files.");
      if ((left.bytes -= size) < 0) throw new KnownFailure("The film folder is too big.");
      // Copied under another name and moved into place: the file may already be there, and a half copy must never be seen.
      const dest = path.join(to, e.name);
      const tmp = `${dest}.${randomBytes(4).toString("hex")}.part`;
      await copyRegular(src, tmp, MAX_FILE_BYTES);
      await chmod(tmp, 0o644);
      await rename(tmp, dest);
      done.push(e.name);
    }
  }
  return done;
}

export interface AnimiRunResult {
  /** The last lines the tool printed (the container keeps eight). */
  tail: string[];
  /** Files the tool made or changed, relative to the film folder. */
  changed: string[];
}

/**
 * Runs one fixed tool on a copy of `filmDir`, then copies the folder it leaves behind back over `filmDir`. A tool that fails
 * changes nothing. Frames are never kept.
 */
export async function runAnimi(ctx: StageContext, a: { runner: ContainerRunner; filmDir: string; job: AnimiJob; workerId?: string }): Promise<AnimiRunResult> {
  await realDir(a.filmDir, "film");
  const tag = randomBytes(4).toString("hex"); // new folder names every time (see renderer.ts)
  const inDir = path.join(ctx.attemptDir, `animi-in-${tag}`);
  const outDir = path.join(ctx.attemptDir, `animi-out-${tag}`);
  const cleanup = () => Promise.all([inDir, outDir].map((d) => rm(d, { recursive: true, force: true }))).catch(() => undefined);
  await cleanup();
  try {
    await mkdir(inDir, { mode: 0o755 });
    await chmod(inDir, 0o755);
    await mkdir(outDir, { mode: 0o700 });
    await chmod(outDir, 0o777); // the container runs as uid 10001; this folder holds nothing else
    await copyTree(a.filmDir, inDir, { files: MAX_FILES, bytes: MAX_TOTAL_BYTES }, 0o755);
    const name = `${NAME_PREFIX}${ctx.claim.stageRunId.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 36)}-${randomBytes(4).toString("hex")}`;
    const { r, tail } = await a.runner.run(ctx, {
      kind: "mango-animi", name, inDir, outDir, animi: a.job,
      config: renderConfig(ctx.config.render), ...(a.workerId !== undefined && { worker: a.workerId }),
    });
    if (r.aborted) throw ctx.signal.reason ?? new Error("stop-motion tool aborted");
    if (r.timedOut) throw new KnownFailure("The stop-motion tool took too long and was stopped.");
    if (r.truncated) throw new KnownFailure("The stop-motion tool printed too much output and was stopped.");
    if (r.code !== 0) throw new KnownFailure(`The ${a.job.tool} step failed (exit ${r.code ?? r.signal}). Last lines: ${tail.slice(-8).join(" | ")}`.slice(0, 1500));
    const made = path.join(outDir, "film");
    if (!(await lstat(made).catch(() => null))?.isDirectory()) throw new KnownFailure(`The ${a.job.tool} step left no film folder.`);
    // Only what the tools make comes back: never the app's own voice takes, credits or sync list, whatever a model-written script did.
    const changed = await copyTree(made, a.filmDir, { files: MAX_FILES, bytes: MAX_TOTAL_BYTES }, 0o755, BACK);
    return { tail, changed };
  } finally {
    await cleanup();
  }
}
