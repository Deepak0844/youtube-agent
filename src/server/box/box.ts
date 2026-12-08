import { lstat } from "node:fs/promises";
import path from "node:path";
import { BOX_LABEL, BOX_LIMITS, boxName, boxRunArgs, gateArgs, networkArgs, type Box, type BoxExec } from "./plan";

export const boxDir = (root: string, videoId: string): string => path.join(root, "videos", videoId, "box");

const DISK_CHECK_MS = 15_000;
const MAX_OUTPUT = 32 * 1024 * 1024;

export function createBox(deps: { exec: BoxExec; root: string; mountRoot: string; cpus?: () => Promise<number> }): Box {
  /** `docker <args>`, keeping only the end of what it prints. */
  async function docker(args: string[], o: { signal?: AbortSignal; timeoutMs?: number; keep?: number } = {}) {
    let output = "";
    const keep = o.keep ?? 256 * 1024;
    const r = await deps.exec(args, { ...(o.signal && { signal: o.signal }), timeoutMs: o.timeoutMs ?? 60_000, maxOutputBytes: MAX_OUTPUT, onLine: (l) => { output = `${output}${l}\n`.slice(-keep); } });
    return { ...r, output };
  }
  const must = async (args: string[], signal: AbortSignal) => {
    const r = await docker(args, { signal });
    if (r.code !== 0) throw new Error(`The box could not start: ${r.output.trim().slice(-300) || "Docker did not answer"}`);
    return r;
  };

  const stop = async (videoId: string): Promise<void> => {
    const name = boxName(videoId);
    await docker(["rm", "-f", name, `${name}-gate`]);
    await docker(["network", "rm", name]);
  };

  /** Measured inside the box: the same on every computer. Not readable (the box is gone) counts as nothing. */
  const tooBig = async (name: string): Promise<boolean> => {
    const r = await docker(["exec", name, "/usr/bin/du", "-sb", "/box"]);
    return Number(/^(\d+)\s/m.exec(r.output)?.[1] ?? 0) > BOX_LIMITS.folderBytes;
  };

  const onBox = async (args: string[]) => {
    if ((await docker(args)).code !== 0) throw new Error("The box is not running.");
  };

  return {
    stop,
    pause: (videoId) => onBox(["pause", boxName(videoId)]),
    resume: (videoId) => onBox(["unpause", boxName(videoId)]),
    async start(videoId, signal) {
      const name = boxName(videoId);
      const version = (await must(["version", "--format", "{{.Server.Version}}"], signal)).output.trim();
      if (!(parseInt(version, 10) >= 28)) throw new Error(`The box could not start: it needs Docker 28 or newer, this computer has ${version || "none"}.`);
      const folder = await lstat(boxDir(deps.root, videoId)).catch(() => null);
      if (!folder?.isDirectory()) throw new Error("The box could not start: the film has no box folder.");
      // Windows and some Docker setups report root as the owner: the box never runs as root.
      const user = folder.uid > 0 ? `${folder.uid}:${folder.gid}` : "10001:10001";
      await stop(videoId); // a leftover of a run that never ended
      try {
        await must(networkArgs(videoId), signal);
        await must(gateArgs(videoId), signal);
        await must(["network", "connect", "bridge", `${name}-gate`], signal);
        const args = boxRunArgs({ videoId, mountRoot: deps.mountRoot, user });
        // Docker refuses more CPUs than it has.
        if (deps.cpus) args[args.indexOf("--cpus") + 1] = String(Math.min(BOX_LIMITS.cpus, await deps.cpus()));
        await must(args, signal);
      } catch (e) {
        await stop(videoId);
        throw e;
      }
    },
    async run(videoId, command, signal) {
      const name = boxName(videoId);
      let full = false;
      const check = async () => {
        if (full || !(await tooBig(name))) return;
        full = true;
        await stop(videoId);
      };
      const poll = setInterval(() => void check().catch(() => undefined), DISK_CHECK_MS);
      try {
        // `timeout` inside the box: killing the docker client does not stop the command.
        const r = await docker(["exec", name, "/usr/bin/timeout", "-k", "5", String(BOX_LIMITS.commandMs / 1000), "bash", "-lc", command], { signal, timeoutMs: BOX_LIMITS.commandMs + 30_000, keep: BOX_LIMITS.outputChars });
        await check();
        return { code: r.code, output: r.output, timedOut: r.timedOut || r.code === 124, ...(full ? { killed: "disk" as const } : {}) };
      } finally {
        clearInterval(poll);
      }
    },
    async hosts(videoId) {
      const r = await docker(["logs", `${boxName(videoId)}-gate`], { keep: 4 * 1024 * 1024 });
      const seen = new Set<string>();
      for (const line of r.output.split("\n")) {
        try {
          const e = JSON.parse(line) as { host?: unknown; decision?: unknown };
          if (e.decision === "allow" && typeof e.host === "string") seen.add(e.host);
        } catch { /* not a log line */ }
      }
      return [...seen];
    },
    // shortcut: removes every box on this Docker, so two studios on one computer would remove each other's; scope by worker if that ever happens.
    async sweep() {
      const ids = async (args: string[]) => (await docker(args)).output.split("\n").filter(Boolean);
      const containers = await ids(["ps", "-aq", "--filter", `label=${BOX_LABEL}`]);
      if (containers.length) await docker(["rm", "-f", ...containers]);
      const networks = await ids(["network", "ls", "-q", "--filter", `label=${BOX_LABEL}`]);
      if (networks.length) await docker(["network", "rm", ...networks]);
    },
  };
}
