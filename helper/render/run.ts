import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

/**
 * Runs `node <args>` for one tool: only PATH, HOME, TMPDIR and the page lock in its environment, its own process group so
 * that what it starts (ffmpeg, Chrome) goes with it on the time limit or when the caller leaves.
 */
export function runTool(args: string[], o: { signal: AbortSignal; timeoutMs: number; onLine(line: string): void }): Promise<{ code: number | null; timedOut: boolean }> {
  const env: Record<string, string> = { MANGO_LOCK: "host" };
  for (const k of ["PATH", "HOME", "TMPDIR", "TEMP", "SystemRoot"]) if (process.env[k]) env[k] = process.env[k]!;
  const posix = process.platform !== "win32";
  const child = spawn(process.execPath, args, { env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"], detached: posix });
  const signalAll = (sig: NodeJS.Signals) => {
    try {
      if (posix) process.kill(-child.pid!, sig);
      else child.kill(sig); // Windows: untested
    } catch { /* already gone */ }
  };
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
