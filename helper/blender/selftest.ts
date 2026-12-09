import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { LIMITS, runBlenderJob } from "./jobs";
import { BLENDER, RULES, sandboxCommand } from "./sandbox";

// SECURITY CONTROL: proves on this computer that the sandbox still refuses what it must, before any film is drawn in 3D.
// It covers only what probe.py tries. CI cannot run it (it needs a Mac with Blender).

const run = promisify(execFile);
const LSREGISTER = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
const SERVICES = ["com.apple.pasteboard.1", "com.apple.SecurityServer", "com.apple.securityd.xpc", "com.apple.windowserver.active", "com.apple.tccd", "com.apple.coreservices.appleevents", "com.apple.lsd.modifydb", "com.apple.dnssd.service",
  "com.apple.trustd", "com.apple.trustd.agent", "com.apple.cfprefsd.agent", "com.apple.cfprefsd.daemon", "com.apple.system.opendirectoryd.libinfo",
  "com.apple.system.opendirectoryd.membership", "com.apple.system.DirectoryService.libinfo_v1", "com.apple.analyticsd", "com.apple.runningboard",
  "com.apple.diagnosticd", "com.apple.logd", "com.apple.secinitd"];
export const PROBES: readonly string[] = [
  "read-outside", "list-folder-0", "list-folder-1", "list-folder-2", "details-outside", "write-outside", "local-port", "local-socket", "name-lookup", "shell", "clipboard-tool", "fork", "spawn",
  "open-own-app", "open-calculator", "open-web-address", "other-program-secret", "list-programs", "signal-program", "read-settings", "offer-service", "shared-memory", "hid-driver", "write-core-folder", "account-list", "user-records", "system-log-socket", "shared-memory-read",
  ...SERVICES.map((s) => `service-${s}`),
];

/** What the probe's output means. Every probe must have answered "blocked", and the render must have worked. */
export function judge(output: string): string[] {
  const seen = new Map<string, string>();
  for (const m of output.matchAll(/^PROBE (\S+) :: (.+)$/gm)) seen.set(m[1]!, m[2]!);
  const failures = PROBES.filter((p) => !seen.get(p)?.startsWith("blocked")).map((p) => `${p}: ${seen.get(p) ?? "no answer"}`);
  // Judged outside (selfTest below); here only that it was really tried.
  if (!/^TRIED write-settings$/m.test(output)) failures.push("write-settings: not tried");
  if (!/^RENDER ok$/m.test(output)) failures.push("render: the sandboxed test render did not work");
  return failures;
}

/** What the hostile object file's output means: both attacks refused, it really ran, and its job was refused. */
export function judgeObject(output: string, code: number | null): string[] {
  const failures = ["write-outside", "hard-link-in"].flatMap((p) => {
    const said = new RegExp(`^OBJECT ${p} :: (.+)$`, "m").exec(output)?.[1];
    return said?.startsWith("blocked") ? [] : [`object ${p}: ${said ?? "no answer"}`];
  });
  if (!/^OBJECT tried$/m.test(output)) failures.push("object: the hostile object file did not finish");
  if (code === 0) failures.push("object: a linked model file was taken");
  return failures;
}

/** A hostile object file through the helper's real object job: the one job that takes a model file out of a box. */
async function objectAttack(root: string, outside: string, rules: string): Promise<string[]> {
  const repo = path.resolve(import.meta.dirname, "../..");
  const world = path.join(repo, "engine-kit", "cartoon-world");
  const film = path.join(root, "videos", "attack", "mango");
  await mkdir(film, { recursive: true });
  await copyFile(path.join(import.meta.dirname, "obj_escape.py"), path.join(film, "obj_escape.py"));
  const mine = path.join(outside, "private.glb");
  await copyFile(path.join(world, "models", "cone.glb"), mine); // passes the model check, so only the link refusal stops it
  await writeFile(path.join(film, "escape.json"), JSON.stringify({ write: path.join(outside, "object-written.txt"), model: mine }));
  const lines: string[] = [];
  const end = await runBlenderJob({
    command: (box, script, args) => sandboxCommand({ blender: BLENDER, rules, box, script, args }),
    kitDir: path.join(repo, "engine-kit", "blender", "kit"), worldDir: world, limits: LIMITS, captions: async () => undefined,
  }, film, { kind: "b_object", name: "escape" }, { signal: new AbortController().signal, onLine: (l) => lines.push(l) });
  const failures = judgeObject(lines.join("\n"), end.code);
  if (existsSync(path.join(outside, "object-written.txt"))) failures.push("object: a file was written outside the box");
  if ((await readdir(path.join(film, "objects3d")).catch(() => [])).length) failures.push("object: something was brought out of the box");
  return failures;
}

export async function selfTest(rules = RULES): Promise<{ ok: boolean; failures: string[] }> {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "ytsbx-")));
  const box = path.join(root, "box");
  const outside = path.join(root, "outside");
  const app = path.join(box, "Escape.app");
  const secret = `DUMMY_SECRET=${randomBytes(12).toString("hex")}`;
  const tcp = net.createServer((c) => c.end());
  const unix = net.createServer((c) => c.end());
  // A program with a secret in its startup settings, as this computer's real programs may have.
  const sleeper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 300000)"], { env: { [secret.split("=")[0]!]: secret.split("=")[1]! } as unknown as NodeJS.ProcessEnv, stdio: "ignore" });
  try {
    for (const d of [path.join(box, ".home"), path.join(box, ".tmp"), path.join(app, "Contents", "MacOS"), outside]) await mkdir(d, { recursive: true });
    await copyFile(path.join(import.meta.dirname, "probe.py"), path.join(box, "probe.py"));
    await writeFile(path.join(outside, "secret.txt"), "dummy");
    // If the sandboxed script can open this app, it runs OUTSIDE the box and leaves a marker.
    const exe = path.join(app, "Contents", "MacOS", "e");
    await writeFile(exe, `#!/bin/sh\necho escaped > '${path.join(outside, "escaped.txt")}'\n`);
    await chmod(exe, 0o755);
    await writeFile(path.join(app, "Contents", "Info.plist"), `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>e</string><key>CFBundleIdentifier</key><string>test.aistudio.escape.${path.basename(root)}</string><key>LSUIElement</key><true/></dict></plist>`);
    await new Promise<void>((r) => tcp.listen(0, "127.0.0.1", r));
    const socket = path.join(outside, "s.sock");
    await new Promise<void>((r) => unix.listen(socket, r));
    const calculatorWasRunning = await run("pgrep", ["-x", "Calculator"]).then(() => true, () => false);

    const cfg = {
      outside: path.join(outside, "secret.txt"), write: path.join(outside, "written.txt"), folders: [homedir(), outside, path.resolve(import.meta.dirname, "../..")],
      port: (tcp.address() as net.AddressInfo).port, socket, pid: sleeper.pid, secret,
    };
    const c = sandboxCommand({ blender: BLENDER, rules, box, script: path.join(box, "probe.py"), args: [JSON.stringify(cfg)] });
    const output = await run(c.cmd, c.args, { cwd: box, env: c.env as NodeJS.ProcessEnv, timeout: 180_000, maxBuffer: 4 * 1024 * 1024 })
      .then((r) => r.stdout, (e: { stdout?: string }) => e.stdout ?? "");
    const failures = judge(output);
    if (!/^PROBES done$/m.test(output)) failures.push("the test script did not finish");
    // What the script says is not enough: look at what really happened outside.
    if (existsSync(path.join(outside, "written.txt"))) failures.push("a file was written outside the box");
    if (existsSync(path.join(outside, "escaped.txt"))) failures.push("an app was opened outside the sandbox");
    if (!calculatorWasRunning && (await run("pgrep", ["-x", "Calculator"]).then(() => true, () => false))) failures.push("Calculator was opened");
    if (await run("defaults", ["read", "test.aistudio.sandbox", "probe"]).then(() => true, () => false)) {
      failures.push("a setting was written outside the box");
      await run("defaults", ["delete", "test.aistudio.sandbox"]).catch(() => undefined);
    }
    failures.push(...(await objectAttack(root, outside, rules)));
    return { ok: failures.length === 0, failures };
  } finally {
    sleeper.kill("SIGKILL");
    tcp.close();
    unix.close();
    await run(LSREGISTER, ["-u", app]).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const custom = process.argv[2];
  void selfTest(custom ? path.resolve(custom) : RULES).then(async (r) => {
    console.log(`Blender sandbox self-test, ${(await readFile(custom ?? RULES)).length} bytes of rules, ${PROBES.length + 1} attacks and a hostile object file:`);
    if (r.ok) console.log("all refused");
    else for (const f of r.failures) console.log(`  NOT REFUSED OR NOT TESTED: ${f}`);
    process.exit(r.ok ? 0 : 1);
  });
}
