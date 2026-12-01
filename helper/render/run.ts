import { spawn as nodeSpawn } from "node:child_process";
import { createInterface } from "node:readline";

/** Stops a tool and everything it started. Mac and Linux: its process group. Windows has no groups, so taskkill walks the tree. Never throws. */
export function killTree(pid: number, sig: NodeJS.Signals, deps: { platform?: NodeJS.Platform; kill?: typeof process.kill; spawn?: typeof nodeSpawn } = {}): void {
  try {
    if ((deps.platform ?? process.platform) === "win32") (deps.spawn ?? nodeSpawn)("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => undefined);
    else (deps.kill ?? process.kill)(-pid, sig);
  } catch { /* already gone */ }
}

/**
 * Runs `node <args>` for one tool: only PATH, HOME, TMPDIR and the page lock in its environment, its own process group so
 * that what it starts (ffmpeg, Chrome) goes with it on the time limit or when the caller leaves.
 */
export function runTool(args: string[], o: { signal: AbortSignal; timeoutMs: number; onLine(line: string): void }): Promise<{ code: number | null; timedOut: boolean }> {
  const env: Record<string, string> = { MANGO_LOCK: "host" };
  for (const k of ["PATH", "HOME", "TMPDIR", "TEMP", "SystemRoot"]) if (process.env[k]) env[k] = process.env[k]!;
  const posix = process.platform !== "win32";
  const child = nodeSpawn(process.execPath, args, { env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"], detached: posix });
  const signalAll = (sig: NodeJS.Signals) => { if (child.pid) killTree(child.pid, sig); };
  let timedOut = false;
  let force: NodeJS.Timeout | undefined;
  const stop = () => {
    signalAll("SIGTERM"); // the browser library closes Chrome on this
    force ??= setTimeout(() => signalAll("SIGKILL"), 5000);
  };
  const timer = setTimeout(() => { timedOut = true; stop(); }, o.timeoutMs);
  o.signal.addEventListener("abort", stop, { once: true });
  if (o.signal.aborted) stop();
  for (const stream of [child.stdout!, child.stderr!]) createInterface({ input: stream }).on("line", o.onLine);
  return new Promise((resolve) => {
    const end = (code: number | null) => {
      clearTimeout(timer);
      if (force) { clearTimeout(force); signalAll("SIGKILL"); } // stopped: nothing of its group stays
      o.signal.removeEventListener("abort", stop);
      resolve({ code, timedOut });
    };
    child.on("close", end);
    child.on("error", () => end(null));
  });
}
