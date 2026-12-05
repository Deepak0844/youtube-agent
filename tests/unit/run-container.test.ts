import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { KnownFailure } from "@/server/core/paid-call";
import { StageAbort, type StageContext } from "@/server/core/stage-handler";
import type { ChildResult, ChildSpec } from "@/server/render/child";
import { createDockerRunner, type ContainerRunner, type DockerRunnerDeps } from "@/server/providers/renderer/container-runner";
import type { RenderRequest } from "@/server/render/render-job";
import { parseProgress, sweepRenderContainers } from "@/server/providers/renderer/run-container";
import { copyRegular } from "@/server/storage/regular-file";

// SECURITY CONTROL: the locked-down render container, driven through the Docker runner with a film sound job.
const IMAGE_ID = "sha256:" + "a".repeat(64);
const OK: ChildResult = { code: 0, signal: null, truncated: false, timedOut: false, aborted: false };

let root: string;
let attemptDir: string;
let logs: string[];
let calls: ChildSpec[];
let ac: AbortController;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "rc-")));
  attemptDir = path.join(root, "videos", "v1", "attempt-r1-1");
  mkdirSync(attemptDir, { recursive: true });
  logs = [];
  calls = [];
  ac = new AbortController();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ctx = () => ({
  stage: { name: "render", videoId: "v1" }, claim: { stageRunId: "run-1", fence: 1 }, config: buildEngineConfig(new Map()), signal: ac.signal, attemptDir,
  log: (l: string) => logs.push(l), nextStep: () => 0, paid: async () => { throw new Error("no paid calls"); },
}) as unknown as StageContext;

const mountOf = (args: string[], dst: string) => args[args.findIndex((a, i) => args[i - 1] === "--mount" && a.includes(`,target=${dst}`))]!;
const job = (): RenderRequest => ({
  kind: "mango-sound", sound: { fps: 30, grain: 0 }, name: "ytstudio-render-run-1-0a1b2c3d",
  inDir: path.join(attemptDir, "sound-in"), outDir: path.join(attemptDir, "sound-out"), worker: "w-1",
  config: { timeoutS: 600, cpus: 4, memoryMb: 4096, pids: 512 },
});

/** Fake docker: `run` prints progress (or does `behave`), `rm -f` succeeds, `ps` lists one id and one hostile line. */
function runner(behave?: (spec: ChildSpec) => ChildResult, over: Partial<DockerRunnerDeps> = {}) {
  return createDockerRunner({
    hostLimits: async () => ({ cpus: 2, memoryMb: 3000 }),
    image: async () => ({ ref: IMAGE_ID, pinned: true }),
    sweepDelayMs: 1,
    runChild: async (spec) => {
      calls.push(spec);
      if (spec.args[0] === "ps") {
        spec.onLine?.("abcdef123456");
        spec.onLine?.("not-an-id; rm -rf /");
      }
      if (spec.args[0] !== "run") return OK;
      if (behave) return behave(spec);
      for (const l of ["PROGRESS 0", "PROGRESS 55", "PROGRESS 100"]) spec.onLine?.(l);
      return OK;
    },
    ...over,
  });
}
const go = (r = runner()) => r.run(ctx(), job());
const run = () => calls.find((c) => c.args[0] === "run")!;
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const removed = () => calls.filter((c) => c.args[0] === "rm").map((c) => c.args);
const forced = () => removed().filter((x) => x[2]!.startsWith("ytstudio-render-"));

describe("render container", () => {
  it("runs docker with every sandbox flag, two exact mounts, no env, and removes the container", async () => {
    await go();
    const s = run();
    expect(s.command).toBe("docker");
    expect(s.envAllow).toEqual(["PATH"]);
    expect(s.timeoutMs).toBe(600_000);
    const name = job().name;
    expect(s.args).toEqual([
      "run", "--rm", "--name", name,
      "--pull=never", "--network", "none", "--read-only", "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=1g,mode=1777", "--shm-size=256m",
      "--user", "10001:10001", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
      "--pids-limit", "512", "--memory", "2700m", "--memory-swap", "2700m", "--cpus", "2", // clamped to the daemon (2 CPUs, 90% of 3000 MB)
      "--ulimit", `fsize=${1024 ** 3}:${1024 ** 3}`, "--ulimit", "core=0:0",
      "--log-driver", "none", "--label", `ytstudio.job=${name}`, "--label", "ytstudio.worker=w-1",
      "--mount", `type=bind,source=${attemptDir}/sound-in,target=/in,readonly`, "--mount", `type=bind,source=${attemptDir}/sound-out,target=/out`,
      "-w", "/tmp", "--entrypoint", "sh", IMAGE_ID, "/opt/mango/sound.sh", "30", "0",
    ]);
    expect(removed().slice(0, 2)).toEqual([["rm", "-f", name], ["rm", "-f", "abcdef123456"]]);
    await tick();
    // the delayed second sweep by label (a container the daemon created after the first rm)
    expect(calls.filter((c) => c.args[0] === "ps").map((c) => c.args)).toEqual([0, 1].map(() => ["ps", "-aq", "--filter", `label=ytstudio.job=${name}`]));
  });

  it("mounts the host-side path of /in and /out when a mapper is given", async () => {
    const toHost = (q: string) => q.replace(root, "/host-root");
    await go(runner(undefined, { hostPath: toHost }));
    const a = run().args;
    expect(mountOf(a, "/in")).toBe(`type=bind,source=${toHost(attemptDir)}/sound-in,target=/in,readonly`);
    expect(mountOf(a, "/out")).toBe(`type=bind,source=${toHost(attemptDir)}/sound-out,target=/out`);
  });

  it("surfaces progress as stage log lines", async () => {
    await go();
    expect(logs.filter((l) => l.startsWith("render: "))).toEqual(["render: 0%", "render: 55%", "render: 100%"]);
    expect(parseProgress("PROGRESS 42")).toBe(42);
    for (const l of ["PROGRESS 101", "progress 4", "PROGRESS 4 x", "x PROGRESS 4"]) expect(parseProgress(l)).toBeNull();
  });

  it("timeout and too much output are reported and the container is force-removed", async () => {
    expect((await go(runner(() => ({ ...OK, code: null, signal: "SIGKILL", timedOut: true })))).r.timedOut).toBe(true);
    expect((await go(runner(() => ({ ...OK, code: null, signal: "SIGTERM", truncated: true })))).r.truncated).toBe(true);
    expect(forced()).toHaveLength(2);
  });

  it("abort: the container is force-removed with its own signal, never the aborted stage signal", async () => {
    const out = await go(runner(() => {
      ac.abort(new StageAbort("cancel"));
      return { ...OK, code: null, signal: "SIGTERM", aborted: true };
    }));
    expect(out.r.aborted).toBe(true);
    expect(forced()).toHaveLength(1);
    expect(calls.find((c) => c.args[0] === "rm")!.signal.aborted).toBe(false);
  });

  it("a failing render reports a redacted tail", async () => {
    const secret = "sk-ant-api03-" + "a".repeat(40);
    const out = await go(runner((spec) => (spec.onLine?.(`Error: boom key=${secret}`), { ...OK, code: 1 })));
    expect(out.r.code).toBe(1);
    expect(out.tail.join(" ")).toContain("boom");
    expect(out.tail.join(" ")).not.toContain(secret);
    expect(forced()).toHaveLength(1);
  });

  it("docker run throwing still removes the container by name and label", async () => {
    await expect(go(runner(() => { throw new Error("spawn failed"); }))).rejects.toThrow(/spawn failed/);
    expect(removed()[0]![0]).toBe("rm");
    expect(calls.some((c) => c.args[0] === "ps")).toBe(true);
  });

  it("an unpinned image falls back to the tag with a log line", async () => {
    const r = await go(runner(undefined, { image: async () => ({ ref: "ytstudio-mango-sound:dev", pinned: false }) }));
    expect(run().args).toContain("ytstudio-mango-sound:dev");
    expect(r.image).toBe("ytstudio-mango-sound:dev");
    expect(logs.some((l) => /not pinned/.test(l))).toBe(true);
  });

  it("asks for the image of the job's own kind", async () => {
    const kinds: string[] = [];
    await go(runner(undefined, { image: async (k) => (kinds.push(k), { ref: IMAGE_ID, pinned: true }) }));
    expect(kinds).toEqual(["mango-sound"]);
  });

  it("a folder that is not a plain absolute path is refused before docker runs", async () => {
    await expect(runner().run(ctx(), { ...job(), inDir: "relative/in" })).rejects.toThrow(KnownFailure);
    expect(calls.filter((c) => c.args[0] === "run")).toHaveLength(0);
  });
});

describe("boot sweep of render containers", () => {
  const fakeRunner = (rows: Array<{ name: string; worker: string }>, over: { listFails?: boolean; failRemove?: string } = {}) => {
    const removed: string[] = [];
    const runner = {
      list: async () => { if (over.listFails) throw new Error("no docker"); return rows; },
      remove: async (n: string) => { if (n === over.failRemove) throw new Error("gone"); removed.push(n); },
    } as unknown as ContainerRunner;
    return { runner, removed };
  };
  const rows = [
    { name: "ytstudio-render-a-1111", worker: "dead-1" }, { name: "ytstudio-render-b-2222", worker: "live-1" },
    { name: "ytstudio-render-c-3333", worker: "dead-1" }, { name: "ytstudio-render-d-4444", worker: "unknown" },
  ];
  it("removes only containers of dead workers; a live sibling's render is left alone", async () => {
    const { runner, removed } = fakeRunner(rows);
    const asked: string[] = [];
    const isAlive = async (id: string) => (asked.push(id), id === "live-1");
    expect(await sweepRenderContainers({ runner, isAlive })).toBe(3); // dead-1 twice, and "unknown" (no worker id: nobody can vouch for it)
    expect(removed.sort()).toEqual(["ytstudio-render-a-1111", "ytstudio-render-c-3333", "ytstudio-render-d-4444"]);
    expect(asked.sort()).toEqual(["dead-1", "live-1", "unknown"]);
  });
  it("a liveness check that fails counts as alive: nothing is removed", async () => {
    const { runner, removed } = fakeRunner(rows);
    expect(await sweepRenderContainers({ runner, isAlive: async () => { throw new Error("db down"); } })).toBe(0);
    expect(removed).toEqual([]);
  });
  it("never throws: a failing list is zero, and one failing removal does not stop the others", async () => {
    expect(await sweepRenderContainers({ runner: fakeRunner([], { listFails: true }).runner, isAlive: async () => false })).toBe(0);
    const { runner, removed } = fakeRunner(rows, { failRemove: "ytstudio-render-a-1111" });
    expect(await sweepRenderContainers({ runner, isAlive: async () => false })).toBe(3);
    expect(removed.sort()).toEqual(["ytstudio-render-b-2222", "ytstudio-render-c-3333", "ytstudio-render-d-4444"]);
  });
});

describe("copyRegular", () => {
  it("reads at most the cap: a bigger file is refused and no partial copy is left", async () => {
    const src = path.join(root, "big.bin");
    writeFileSync(src, Buffer.alloc(100));
    const dest = path.join(root, "copy.bin");
    await expect(copyRegular(src, dest, 10)).rejects.toThrow(/bigger than 10 bytes/);
    expect(existsSync(dest)).toBe(false);
    await copyRegular(src, path.join(root, "ok.bin"), 100);
    expect(readFileSync(path.join(root, "ok.bin")).length).toBe(100);
  });
});
