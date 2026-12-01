import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { sizeOf } from "./box";

// SECURITY CONTROL: one Blender run with a limit on time, memory and disk. Over any of them, or when the caller leaves,
// its whole process group is killed. The sandbox itself limits none of these.

const run = promisify(execFile);

export interface Limited {
  code: number | null;
  timedOut: boolean;
  /** Why the helper stopped it, when a limit did. */
  over: "memory" | "disk" | null;
}

export async function runLimited(
  c: { cmd: string; args: string[]; env: Record<string, string> },
  o: { box: string; timeoutMs: number; memoryBytes: number; boxBytes: number; pollMs: number; signal: AbortSignal; onLine(line: string): void },
): Promise<Limited> {
  if (o.signal.aborted) return { code: null, timedOut: false, over: null };
  const child = spawn(c.cmd, c.args, { cwd: o.box, env: c.env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const kill = () => {
    try { process.kill(-child.pid!, "SIGKILL"); } catch { /* already gone */ }
  };
  let timedOut = false;
  let over: Limited["over"] = null;
  const timer = setTimeout(() => { timedOut = true; kill(); }, o.timeoutMs);
  let looking = false;
  const poll = setInterval(() => {
    if (looking) return;
    looking = true;
    void (async () => {
      const kb = await run("ps", ["-o", "rss=", "-p", String(child.pid)]).then((r) => Number(r.stdout.trim()), () => 0);
      if (kb * 1024 > o.memoryBytes) over = "memory";
      else if ((await sizeOf(o.box)) > o.boxBytes) over = "disk";
      if (over) kill();
      looking = false;
    })();
  }, o.pollMs);
  o.signal.addEventListener("abort", kill, { once: true });
  for (const stream of [child.stdout!, child.stderr!]) createInterface({ input: stream }).on("line", o.onLine);
  return new Promise((resolve) => {
    const end = (code: number | null) => {
      clearTimeout(timer);
      clearInterval(poll);
      o.signal.removeEventListener("abort", kill);
      kill(); // nothing of its group stays
      resolve({ code, timedOut, over });
    };
    child.on("close", end);
    child.on("error", () => end(null));
  });
}
