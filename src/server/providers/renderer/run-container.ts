import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { redactLine } from "@/server/core/log-redact";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { progressOf } from "@/server/mango/jobs";
import type { ChildResult, ChildSpec } from "@/server/render/child";
import { assertRealDir, JOB_LABEL, RENDER_IMAGE } from "@/server/render/runner";
import type { ContainerRunner } from "./container-runner";

// What every render container needs around its `docker run` (the locks themselves are in render-job.ts / runner.ts):
// the pinned image id, progress lines, the forced removal afterwards and the boot sweep of dead workers' containers.

const CONTAINER_ID = /^[0-9a-f]{12,64}$/;

/** "PROGRESS <0-100>" from render-entry.mjs, else null. */
export function parseProgress(line: string): number | null {
  const m = /^PROGRESS (\d{1,3})$/.exec(line);
  const n = m ? Number(m[1]) : NaN;
  return n >= 0 && n <= 100 ? n : null;
}

const run = promisify(execFile);
const dockerEnv = () => ({ PATH: process.env.PATH ?? "/usr/bin:/bin" }) as unknown as NodeJS.ProcessEnv; // PATH only: no DOCKER_HOST/CONFIG, no secrets

/** Image id of the render image (`docker image inspect`), resolved once at worker boot. Falls back to the tag. Never throws. */
export async function resolveRenderImage(image = RENDER_IMAGE): Promise<{ ref: string; pinned: boolean }> {
  try {
    const { stdout } = await run("docker", ["image", "inspect", "-f", "{{.Id}}", image], { env: dockerEnv(), timeout: 15_000 });
    const id = stdout.trim();
    if (/^sha256:[0-9a-f]{64}$/.test(id)) return { ref: id, pinned: true };
  } catch {
    /* fall through */
  }
  return { ref: image, pinned: false };
}

/**
 * Boot: removes render containers whose worker is dead (its Postgres advisory lock is free, see child-processes.ts). A live
 * worker's containers (a sibling on the same daemon) are never touched; a liveness check that fails counts as alive.
 * Best effort, never throws.
 */
export async function sweepRenderContainers(deps: {
  runner: Pick<ContainerRunner, "list" | "remove">;
  isAlive(workerId: string): Promise<boolean>;
}): Promise<number> {
  try {
    const byWorker = new Map<string, string[]>();
    for (const { name, worker } of await deps.runner.list()) byWorker.set(worker, [...(byWorker.get(worker) ?? []), name]);
    let removed = 0;
    for (const [worker, names] of byWorker) {
      if (await deps.isAlive(worker).catch(() => true)) continue; // a liveness check that fails counts as alive: never remove on a guess
      for (const name of names) {
        if (await deps.runner.remove(name).then(() => true, () => false)) removed++;
      }
    }
    return removed;
  } catch {
    return 0; // a clean-up must never throw
  }
}

export async function realDir(p: string, what: string): Promise<void> {
  try {
    await assertRealDir(p, what);
  } catch (e) {
    throw new KnownFailure(`The render ${what} folder is missing or not a plain folder (${(e as Error).message}).`);
  }
}

/**
 * Runs one `docker run` (args from renderArgs) and always removes the container afterwards. PROGRESS lines go to
 * ctx.progress; other lines are redacted, logged and the last 8 kept in `tail`.
 */
export async function runRenderContainer(
  deps: { runChild(spec: ChildSpec): Promise<ChildResult>; sweepDelayMs?: number },
  ctx: StageContext,
  o: { name: string; args: string[]; timeoutMs: number; maxOutputBytes: number },
): Promise<{ r: ChildResult; tail: string[] }> {
  const docker = (dargs: string[], onLine?: (l: string) => void) =>
    deps.runChild({
      command: "docker", args: dargs, cwd: ctx.attemptDir, envAllow: ["PATH"], timeoutMs: 30_000, maxOutputBytes: 64 * 1024,
      signal: new AbortController().signal, stageRunId: ctx.claim.stageRunId, onLine,
    }).catch(() => undefined);
  const sweepByLabel = async () => {
    const ids: string[] = [];
    await docker(["ps", "-aq", "--filter", `label=${JOB_LABEL}=${o.name}`], (l) => { if (CONTAINER_ID.test(l.trim())) ids.push(l.trim()); });
    if (ids.length > 0) await docker(["rm", "-f", ...ids]);
  };

  const tail: string[] = [];
  const drawn = new Map<string, [number, number]>(); // the film video tool counts frames per worker
  let r: ChildResult;
  try {
    r = await deps.runChild({
      command: "docker", args: o.args, cwd: ctx.attemptDir, cwdRoot: ctx.attemptDir, envAllow: ["PATH"],
      timeoutMs: o.timeoutMs, maxOutputBytes: o.maxOutputBytes, signal: ctx.signal, stageRunId: ctx.claim.stageRunId,
      onLine: (line) => {
        const p = parseProgress(line) ?? progressOf(line, drawn);
        if (p !== null) { ctx.progress?.(p); return ctx.log(`render: ${p}%`); }
        const clean = redactLine(line).slice(0, 300);
        if (!clean.trim()) return;
        ctx.log(`render: ${clean}`);
        tail.push(clean);
        if (tail.length > 8) tail.shift();
      },
    });
  } finally {
    // Killing the docker CLI does not stop the container: remove it by name, then by label now and once more shortly
    // after (the daemon may still create it after the CLI died). Each call has its own signal, never the stage's.
    await docker(["rm", "-f", o.name]);
    await sweepByLabel();
    setTimeout(() => void sweepByLabel(), deps.sweepDelayMs ?? 1000).unref();
  }
  return { r, tail };
}
