import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { createBox } from "@/server/box/box";
import { BOX_LIMITS, boxRunArgs, gateArgs, type BoxExec } from "@/server/box/plan";

const ID = "01890000-0000-7000-8000-000000000001";
const signal = new AbortController().signal;
let root = "";
beforeAll(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "box-")));
  await mkdir(path.join(root, "videos", ID, "box"), { recursive: true });
});

const args = () => boxRunArgs({ videoId: ID, mountRoot: "/host/data", user: "501:20" });
const after = (a: string[], flag: string) => a.filter((_, i) => a[i - 1] === flag);

describe("the box's docker arguments", () => {
  it("locks the container down", () => {
    const a = args();
    expect(after(a, "--cap-drop")).toEqual(["ALL"]);
    expect(after(a, "--security-opt")).toEqual(["no-new-privileges"]);
    expect(a).toContain("--read-only");
    expect(after(a, "--pids-limit")).toEqual(["512"]);
    expect(after(a, "--memory")).toEqual(["4096m"]);
    expect(after(a, "--network")).toEqual([`aistudio-box-${ID}`]);
  });

  it("mounts only the film's own box folder, and no Docker socket", () => {
    expect(after(args(), "--mount")).toEqual([`type=bind,source=/host/data/videos/${ID}/box,target=/box`]);
    expect(args().join(" ")).not.toContain("docker.sock");
    expect(args()).not.toContain("-v");
  });

  it("builds the environment from a fixed list", () => {
    const names = after(args(), "-e").map((e) => e.split("=")[0]);
    for (const n of names) expect(["HOME", "HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "PIP_USER", "PIP_BREAK_SYSTEM_PACKAGES", "npm_config_prefix"]).toContain(n);
  });

  it("refuses root and anything that is not a video id", () => {
    expect(() => boxRunArgs({ videoId: ID, mountRoot: "/d", user: "0:0" })).toThrow();
    expect(() => boxRunArgs({ videoId: "../x", mountRoot: "/d", user: "501:20" })).toThrow();
  });
});

type Answer = { code?: number; lines?: string[] };
function fake(answer: (args: string[]) => Answer = () => ({}), free = () => 100 * 1024 ** 3) {
  const calls: string[][] = [];
  const exec: BoxExec = async (a, o) => {
    calls.push(a);
    if (a.includes("bash")) await new Promise((r) => setTimeout(r, 30));
    const r = answer(a);
    for (const l of r.lines ?? (a[0] === "version" ? ["29.4.0"] : [])) o.onLine?.(l);
    return { code: r.code ?? 0, signal: null, timedOut: false, truncated: false };
  };
  return { calls, box: createBox({ exec, root, mountRoot: "/host/data", freeBytes: async () => free(), checkMs: 5 }) };
}
const isCommand = (a: string[]) => a[0] === "exec" && a.includes("bash");
const isMeasure = (a: string[]) => a.join(" ").includes("/usr/bin/du -sb /box");
const verbs = (calls: string[][]) => calls.map((a) => (isCommand(a) ? "command" : a[0])).filter((v) => ["pause", "unpause", "command"].includes(v!));
const removed = (calls: string[][]) => calls.some((a) => a[0] === "rm" && a.includes(`aistudio-box-${ID}`));

describe("createBox", () => {
  it("starts an isolated internal network, a gatekeeper with the limits, then the box", async () => {
    const { calls, box } = fake();
    await box.start(ID, signal);
    const net = calls.find((a) => a[0] === "network" && a[1] === "create")!;
    expect(net).toContain("--internal");
    expect(net).toContain("com.docker.network.bridge.gateway_mode_ipv4=isolated");
    const gate = calls.find((a) => a[0] === "run" && a.includes(`aistudio-box-${ID}-gate`))!;
    expect(gate).toContain("EGRESS_IPV4_ONLY=1");
    expect(gate).toContain(`EGRESS_MAX_BYTES=${BOX_LIMITS.netBytes}`);
  });

  it("refuses a Docker older than 28, which cannot isolate the network", async () => {
    const { calls, box } = fake((a) => (a[0] === "version" ? { lines: ["27.5.1"] } : {}));
    await expect(box.start(ID, signal)).rejects.toThrow(/Docker 28/);
    expect(calls.some((a) => a[0] === "run")).toBe(false);
  });

  it("removes what it made when a step fails", async () => {
    const { calls, box } = fake((a) => (a[0] === "run" ? { code: 125, lines: ["no such image"] } : {}));
    await expect(box.start(ID, signal)).rejects.toThrow(/box could not start/i);
    expect(removed(calls)).toBe(true);
  });

  it("passes the command to the shell as one argument", async () => {
    const { calls, box } = fake((a) => (isCommand(a) ? { lines: ["hello"] } : {}));
    expect(await box.run(ID, "echo hello; rm -rf /", signal)).toEqual({ code: 0, output: "hello\n", timedOut: false });
    expect(calls.find(isCommand)!.slice(-5)).toEqual(["bash", "--noprofile", "--norc", "-c", "echo hello; rm -rf /"]);
  });

  it("says when a command ran out of time", async () => {
    const { box } = fake((a) => (isCommand(a) ? { code: 124 } : {}));
    expect(await box.run(ID, "sleep 999", signal)).toMatchObject({ timedOut: true });
  });

  it("keeps only the end of a long output", async () => {
    const { box } = fake((a) => (isCommand(a) ? { lines: ["a".repeat(20_000), "THE END"] } : {}));
    const r = await box.run(ID, "yes", signal);
    expect(r.output.length).toBe(BOX_LIMITS.outputChars);
    expect(r.output.endsWith("THE END\n")).toBe(true);
  });

  it("removes the box when its folder grows past the limit", async () => {
    const { calls, box } = fake((a) => (isMeasure(a) ? { lines: [`${BOX_LIMITS.folderBytes + 1}\t/box`] } : {}));
    expect(await box.run(ID, "dd if=/dev/zero of=big", signal)).toMatchObject({ killed: "disk" });
    expect(removed(calls)).toBe(true);
  });

  it("keeps the box frozen except while a command runs", async () => {
    const { calls, box } = fake();
    await box.run(ID, "ls", signal);
    expect(verbs(calls)).toEqual(["unpause", "command", "pause"]);
  });

  it("removes a box it cannot freeze", async () => {
    const { calls, box } = fake((a) => (a[0] === "pause" || a[0] === "inspect" ? { code: 1 } : {}));
    await box.run(ID, "ls", signal);
    expect(removed(calls)).toBe(true);
  });

  it("counts a box that is already frozen as frozen", async () => {
    const { box } = fake((a) => (a[0] === "pause" ? { code: 1 } : a[0] === "inspect" ? { lines: ["true"] } : {}));
    await expect(box.pause(ID)).resolves.toBeUndefined();
  });

  it("opens hidden folders before measuring, and measures while the command is still running", async () => {
    const { calls, box } = fake();
    await box.run(ID, "ls", signal);
    expect(calls.find(isMeasure)!.join(" ")).toContain("chmod -R u+rwX /box");
    expect(calls.findIndex(isMeasure)).toBeGreaterThan(calls.findIndex(isCommand));
    expect(calls.filter(isMeasure).length).toBeGreaterThan(1);
  });

  it("removes the box when the computer is nearly out of disk, and will not start one then", async () => {
    let free = 100 * 1024 ** 3;
    const { calls, box } = fake(undefined, () => free);
    await box.start(ID, signal);
    free = BOX_LIMITS.freeBytes - 1;
    expect(await box.run(ID, "ls", signal)).toMatchObject({ killed: "disk" });
    expect(removed(calls)).toBe(true);
    await expect(box.start(ID, signal)).rejects.toThrow(/disk space/);
  });

  it("caps both logs, and the box ends by itself", () => {
    for (const a of [args(), gateArgs(ID)]) expect(after(a, "--log-opt")).toEqual(["max-size=10m", "max-file=2"]);
    expect(args()).toContain("--rm");
    expect(args().slice(-2)).toEqual(["sleep", String(BOX_LIMITS.lifeSeconds)]);
  });

  it("lists the hosts the gatekeeper allowed, once each", async () => {
    const log = (host: string, decision: string) => JSON.stringify({ kind: "connect", host, port: 443, decision });
    const { box } = fake((a) => (a[0] === "logs" ? { lines: [log("pypi.org", "allow"), log("10.0.0.1", "block"), "not json", log("pypi.org", "allow")] } : {}));
    expect(await box.hosts(ID)).toEqual(["pypi.org"]);
  });

  it("sweeps every labelled container and network", async () => {
    const { calls, box } = fake((a) => (a[0] === "ps" ? { lines: ["abc", "def"] } : a[1] === "ls" ? { lines: ["net1"] } : {}));
    await box.sweep();
    expect(calls).toContainEqual(["rm", "-f", "abc", "def"]);
    expect(calls).toContainEqual(["network", "rm", "net1"]);
    expect(calls.find((a) => a[0] === "ps")).toContain("label=aistudio.box");
  });
});
