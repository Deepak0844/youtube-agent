import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { KnownFailure } from "@/server/core/paid-call";
import { StageAbort, type StageContext } from "@/server/core/stage-handler";
import type { ChildResult, ChildSpec } from "@/server/render/child";
import { createDockerRunner, type ContainerRunner, type DockerRunnerDeps } from "@/server/providers/renderer/container-runner";
import { parseProgress, sweepRenderContainers } from "@/server/providers/renderer/run-container";
import { createThumbnailRenderer } from "@/server/providers/renderer/thumbnail-container";
import { copyRegular } from "@/server/storage/regular-file";

// SECURITY CONTROL: the locked-down render container, driven through the thumbnail card (the one render left).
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
  stage: { name: "thumbnail", videoId: "v1" }, claim: { stageRunId: "run-1", fence: 1 }, config: buildEngineConfig(new Map()), signal: ac.signal, attemptDir,
  log: (l: string) => logs.push(l), nextStep: () => 0, paid: async () => { throw new Error("no paid calls"); },
}) as unknown as StageContext;

const mountOf = (args: string[], dst: string) => args[args.findIndex((a, i) => args[i - 1] === "--mount" && a.includes(`,target=${dst}`))]!;
const pngHead = () => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b, 0);
  b.write("IHDR", 12);
  b.writeUInt32BE(1280, 16);
  b.writeUInt32BE(720, 20);
  return b;
};

/** Fake docker: `run` writes out.png into the mounted out dir (or does `behave`), `rm -f` succeeds. */
function renderer(behave?: (spec: ChildSpec, outDir: string) => ChildResult, over: Partial<DockerRunnerDeps> = {}) {
  return createThumbnailRenderer({
    root, workerId: "w-1",
    runner: createDockerRunner({
      kitDir: path.resolve("remotion/kit"),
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
        const outDir = /source=([^,]+),/.exec(mountOf(spec.args, "/out"))![1]!;
        if (behave) return behave(spec, outDir);
        for (const l of ["PROGRESS 0", "PROGRESS 55", "PROGRESS 100"]) spec.onLine?.(l);
        writeFileSync(path.join(outDir, "out.png"), pngHead());
        return OK;
      },
      ...over,
    }),
  });
}
const draw = (r = renderer()) => r.draw(ctx(), { title: "T", seed: "v1", outFile: "t.png" });
const run = () => calls.find((c) => c.args[0] === "run")!;
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const removed = () => calls.filter((c) => c.args[0] === "rm").map((c) => c.args);
const forced = () => removed().filter((x) => x[2]!.startsWith("ytstudio-render-"));

describe("render container", () => {
  it("runs docker with every sandbox flag, three exact mounts, no env, and removes the container", async () => {
    await draw();
    const s = run();
    expect(s.command).toBe("docker");
    expect(s.envAllow).toEqual(["PATH"]);
    expect(s.timeoutMs).toBe(300_000);
    const a = s.args;
    const name = a[a.indexOf("--name") + 1]!;
    expect(name).toMatch(/^ytstudio-render-run-1-[0-9a-f]{8}$/);
    expect(a).toEqual([
      "run", "--rm", "--name", name,
      "--pull=never", "--network", "none", "--read-only", "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=1g,mode=1777", "--shm-size=256m",
      "--user", "10001:10001", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
      "--pids-limit", "512", "--memory", "2700m", "--memory-swap", "2700m", "--cpus", "2", // clamped to the daemon (2 CPUs, 90% of 3000 MB)
      "--log-driver", "none", "--label", `ytstudio.job=${name}`, "--label", "ytstudio.worker=w-1",
      "--mount", `type=bind,source=${attemptDir}/thumb-in,target=/in,readonly`, "--mount", `type=bind,source=${attemptDir}/thumb-out,target=/out`, "--mount", `type=bind,source=${path.resolve("remotion/kit")},target=/opt/render/kit,readonly`,
      "-w", "/tmp", "--entrypoint", "node", IMAGE_ID, "/opt/render/kit/render-entry.mjs", "/in", "/out/out.png",
    ]);
    expect(removed().slice(0, 2)).toEqual([["rm", "-f", name], ["rm", "-f", "abcdef123456"]]);
    await tick();
    // the delayed second sweep by label (a container the daemon created after the first rm)
    expect(calls.filter((c) => c.args[0] === "ps").map((c) => c.args)).toEqual([0, 1].map(() => ["ps", "-aq", "--filter", `label=ytstudio.job=${name}`]));
    await draw();
    const names = calls.filter((c) => c.args[0] === "run").map((c) => c.args[c.args.indexOf("--name") + 1]);
    expect(new Set(names).size).toBe(2);
  });

  it("without kitDir (production) only /in and /out are mounted: the kit is inside the image", async () => {
    await draw(renderer(undefined, { kitDir: undefined }));
    const a = run().args;
    expect(a.filter((_, i) => a[i - 1] === "--mount")).toEqual([`type=bind,source=${attemptDir}/thumb-in,target=/in,readonly`, `type=bind,source=${attemptDir}/thumb-out,target=/out`]);
  });

  it("mounts the host-side path of /in and /out when a mapper is given", async () => {
    const toHost = (q: string) => q.replace(root, "/host-root");
    await draw(renderer((_, outDir) => (writeFileSync(path.join(outDir.replace("/host-root", root), "out.png"), pngHead()), OK), { hostPath: toHost }));
    const a = run().args;
    expect(mountOf(a, "/in")).toBe(`type=bind,source=${toHost(attemptDir)}/thumb-in,target=/in,readonly`);
    expect(mountOf(a, "/out")).toBe(`type=bind,source=${toHost(attemptDir)}/thumb-out,target=/out`);
  });

  it("surfaces progress as stage log lines", async () => {
    await draw();
    expect(logs.filter((l) => l.startsWith("render: "))).toEqual(["render: 0%", "render: 55%", "render: 100%"]);
    expect(parseProgress("PROGRESS 42")).toBe(42);
    for (const l of ["PROGRESS 101", "progress 4", "PROGRESS 4 x", "x PROGRESS 4"]) expect(parseProgress(l)).toBeNull();
  });

  it("timeout: known failure and the container is force-removed", async () => {
    const p = draw(renderer(() => ({ ...OK, code: null, signal: "SIGKILL", timedOut: true })));
    await expect(p).rejects.toThrow(KnownFailure);
    await expect(p).rejects.toThrow(/too long/);
    expect(forced()).toHaveLength(1);
  });

  it("abort: rejects with the stage's reason and the container is force-removed", async () => {
    const p = draw(renderer(() => {
      ac.abort(new StageAbort("cancel"));
      return { ...OK, code: null, signal: "SIGTERM", aborted: true };
    }));
    await expect(p).rejects.toBeInstanceOf(StageAbort);
    expect(forced()).toHaveLength(1);
    // the rm call has its own signal, never the aborted stage signal
    expect(calls.find((c) => c.args[0] === "rm")!.signal.aborted).toBe(false);
  });

  it("a failing render reports a redacted tail; over-long output fails", async () => {
    const secret = "sk-ant-api03-" + "a".repeat(40);
    const p = draw(renderer((spec) => (spec.onLine?.(`Error: boom key=${secret}`), { ...OK, code: 1 })));
    const msg = await p.then(() => "", (e: Error) => e.message);
    expect(msg).toContain("boom");
    expect(msg).not.toContain(secret);
    expect(forced()).toHaveLength(1);
    await expect(draw(renderer(() => ({ ...OK, code: null, signal: "SIGTERM", truncated: true })))).rejects.toThrow(/too much output/);
  });

  it("docker run throwing still removes the container by name and label", async () => {
    await expect(draw(renderer(() => { throw new Error("spawn failed"); }))).rejects.toThrow(/spawn failed/);
    expect(removed()[0]![0]).toBe("rm");
    expect(calls.some((c) => c.args[0] === "ps")).toBe(true);
  });

  it("an unpinned image falls back to the tag with a log line", async () => {
    const r = await draw(renderer(undefined, { image: async () => ({ ref: "ytstudio-render:dev", pinned: false }) }));
    expect(run().args).toContain("ytstudio-render:dev");
    expect(r.image).toBe("ytstudio-render:dev");
    expect(logs.some((l) => /not pinned/.test(l))).toBe(true);
  });

  it("a symlinked, FIFO or oversized out.png fails fast without hanging", async () => {
    const real = path.join(root, "real.png");
    writeFileSync(real, pngHead());
    await expect(draw(renderer((_, out) => (symlinkSync(real, path.join(out, "out.png")), OK)))).rejects.toThrow(/no thumbnail/);
    await expect(draw(renderer((_, out) => (execFileSync("mkfifo", [path.join(out, "out.png")]), OK)))).rejects.toThrow(/no thumbnail/);
    await expect(draw(renderer((_, out) => (writeFileSync(path.join(out, "out.png"), Buffer.alloc(20 * 1024 * 1024)), OK)))).rejects.toThrow(/too big/);
  }, 5000);

  it("a missing or symlinked kit folder is refused before docker runs", async () => {
    const link = path.join(root, "kitlink");
    symlinkSync(path.resolve("remotion/kit"), link);
    await expect(draw(renderer(undefined, { kitDir: link }))).rejects.toThrow(KnownFailure);
    await expect(draw(renderer(undefined, { kitDir: path.join(root, "nope") }))).rejects.toThrow(KnownFailure);
    expect(calls.filter((c) => c.args[0] === "run")).toHaveLength(0);
  });

  it("a symlinked picture in storage is refused before docker runs", async () => {
    mkdirSync(path.join(root, "assets", "j1"), { recursive: true });
    copyFileSync("tests/fixtures/assets/plain.png", path.join(root, "assets", "j1", "main.png"));
    symlinkSync(path.join(root, "assets", "j1", "main.png"), path.join(root, "assets", "j1", "link.png"));
    await expect(renderer().draw(ctx(), { title: "T", seed: "v1", pictureRef: "assets/j1/link.png", outFile: "t.png" })).rejects.toThrow(KnownFailure);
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

describe("render-entry.mjs", () => {
  const src = readFileSync(path.join(process.cwd(), "remotion/kit/render-entry.mjs"), "utf8");
  it("takes exactly two absolute folders and draws one 1280x720 png", () => {
    expect(src).toContain("extra.length > 0");
    expect(src).toContain("composition.width !== 1280 || composition.height !== 720");
    expect(src).toContain('imageFormat: "png", inputProps');
  });
});
