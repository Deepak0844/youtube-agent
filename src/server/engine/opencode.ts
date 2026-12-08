import { execFile, spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { OC_MODEL } from "@/server/core/settings-registry";
import type { McpServerSpec } from "./mcp/host";
import { createOpenCodeReader, type OcError } from "./opencode-stream";

// OpenCode as the second film engine (ADR 0016). The lock is the same as Claude Code's: only the run's work folder, no shell,
// no web, only the app's tools. All of it was probed on 2.4.1 (2026-12-08):
// - the config travels in the environment, so no file in or above work/ can change it;
// - HOME is an empty folder, else the owner's skills and CLAUDE.md are loaded; the XDG folders keep logins working;
// - `external_directory` is ALLOWED by default and must be denied; the worktree remover is only stopped by `edit /*`;
// - MCP "code mode" has its own fetch, so the app's tools are direct (`codemode: false`).

export interface OpenCodeProgram { bin: string; version: string; dataHome: string; cacheHome: string; stateHome: string }
type Runner = (bin: string, args: string[]) => Promise<string>;

const exec: Runner = (bin, args) =>
  new Promise((resolve, reject) => execFile(bin, args, { timeout: 30_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout))));

const rule = (effect: "allow" | "deny", action: string, resource = "*") => ({ action, resource, effect });

export function openCodeConfig(o: { maxTurns: number; server?: McpServerSpec }): Record<string, unknown> {
  // The last matching rule wins. Inside paths are matched relative to work/, so the `/*` and `?:*` denies only reach outside.
  const permissions = [
    rule("deny", "*"),
    ...["read", "glob", "grep", "edit"].map((a) => rule("allow", a)),
    ...[".opencode/*", "opencode.json*", ".claude/*", "ref/*", "input/*", "/*", "?:*"].map((r) => rule("deny", "edit", r)),
    rule("allow", "engine_*"),
    rule("deny", "external_directory"),
  ];
  return {
    agents: { film: { description: "Locked film run", mode: "primary", steps: o.maxTurns, permissions } },
    ...(o.server && { mcp: { servers: { engine: { type: "local", command: [o.server.command, ...o.server.args], environment: o.server.env, codemode: false } } } }),
  };
}

export function openCodeEnv(o: { base: Record<string, string | undefined>; program: OpenCodeProgram; homeDir: string; configDir: string; config: Record<string, unknown> }): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of ["PATH", "LANG", "TERM", "USER"]) {
    const v = o.base[name];
    if (v !== undefined) env[name] = v;
  }
  return {
    ...env,
    HOME: o.homeDir,
    XDG_DATA_HOME: o.program.dataHome,
    XDG_CACHE_HOME: o.program.cacheHome,
    XDG_STATE_HOME: o.program.stateHome,
    OPENCODE_CONFIG_DIR: o.configDir,
    OPENCODE_DISABLE_PROJECT_CONFIG: "1",
    OPENCODE_DISABLE_CLAUDE_CODE: "1",
    OPENCODE_CONFIG_CONTENT: JSON.stringify(o.config),
  };
}

/** The prompt goes through stdin, never through these arguments. A session id is only ever one OpenCode made itself. */
export function openCodeArgs(o: { model: string; sessionId: string | null }): string[] {
  if (!OC_MODEL.test(o.model)) throw new Error("bad OpenCode model");
  return ["--standalone", "run", "--archived", "--agent", "film", "-m", o.model, "--format", "json", ...(o.sessionId ? ["-s", o.sessionId] : [])];
}

const newer = (a: string, b: string) => b.localeCompare(a, undefined, { numeric: true });

/** The typed path, else the newest desktop app's program (Mac), else `opencode` on the PATH. Version 2 or later only. */
export async function findOpenCode(o: { override: string; platform: NodeJS.Platform; home: string; pathEnv: string; run?: Runner }): Promise<OpenCodeProgram | null> {
  const run = o.run ?? exec;
  const candidates: string[] = [];
  if (o.override) candidates.push(o.override);
  else {
    if (o.platform === "darwin") {
      const cli = path.join(o.home, "Library", "Application Support", "ai.opencode.desktop", "cli");
      for (const v of (await readdir(cli).catch(() => [] as string[])).sort(newer)) candidates.push(path.join(cli, v, "opencode-cli"));
    }
    const name = o.platform === "win32" ? "opencode.exe" : "opencode";
    for (const dir of o.pathEnv.split(path.delimiter)) if (dir) candidates.push(path.join(dir, name));
  }
  for (const bin of candidates) {
    try {
      await access(bin, constants.X_OK);
      const version = /^opencode v(\d+\.\d+\.\d+\S*)/m.exec(await run(bin, ["--version"]))?.[1];
      if (!version || Number(version.split(".")[0]) < 2) continue;
      const paths = await run(bin, ["debug", "paths"]);
      const parent = (key: string) => {
        const found = new RegExp(`^${key}\\s+(.+)$`, "m").exec(paths)?.[1]?.trim();
        return found ? path.dirname(found) : null;
      };
      const [dataHome, cacheHome, stateHome] = [parent("data"), parent("cache"), parent("state")];
      if (dataHome && cacheHome && stateHome) return { bin, version, dataHome, cacheHome, stateHome };
    } catch { /* not there, or not runnable */ }
  }
  return null;
}

/** The models OpenCode offers right now (free ones, and those of any account it is signed in to). */
export async function listOpenCodeModels(program: OpenCodeProgram, run: Runner = exec): Promise<string[]> {
  return (await run(program.bin, ["--standalone", "models"])).split("\n").map((l) => l.trim()).filter((l) => OC_MODEL.test(l));
}

const COLOURS = { red: [255, 0, 0], green: [0, 160, 0], blue: [0, 0, 255], yellow: [255, 230, 0] } as const;
export type Colour = keyof typeof COLOURS;

export function twoColourPng(left: Colour, right: Colour): Buffer {
  const side = 128;
  const row = Buffer.from([0, ...Array.from({ length: side }, (_, x) => COLOURS[x < side / 2 ? left : right]).flat()]);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side, 0);
  head.writeUInt32BE(side, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: side }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}

export const sawColours = (answer: string, left: Colour, right: Colour): boolean =>
  new RegExp(`LEFT\\s*=\\s*${left}\\b`, "i").test(answer) && new RegExp(`RIGHT\\s*=\\s*${right}\\b`, "i").test(answer);

/** Why no answer came, in words for the owner. */
export function noAnswer(model: string, error: OcError | null, now: Date = new Date()): string {
  if (error && (error.type === "provider.free-limit" || error.status === 429)) {
    const when = error.retryAfterMs === null ? "later" : `after ${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(Math.ceil((now.getTime() + error.retryAfterMs) / 60_000) * 60_000))} IST`;
    return `OpenCode's free limit is used up, for every free model. Try again ${when}.`;
  }
  if (error?.type === "provider.invalid-request") return `OpenCode could not use ${model}: ${error.message.slice(0, 200).replace(/\.$/, "")}.`;
  return `${model} gave no answer${error ? ` (${error.type})` : ""}. Try again later.`;
}

/**
 * Whether a model can see a picture it opens: one locked run on a two-colour picture, with colours picked afresh so a guess
 * does not pass. No answer (limit, retired model, no network) says nothing about the model: the error comes back instead.
 */
export async function checkPictures(program: OpenCodeProgram, model: string, base: Record<string, string | undefined> = process.env): Promise<{ sees: boolean } | { sees: null; error: OcError | null }> {
  const names = Object.keys(COLOURS) as Colour[];
  const left = names[Math.floor(Math.random() * names.length)]!;
  const others = names.filter((c) => c !== left);
  const right = others[Math.floor(Math.random() * others.length)]!;
  const dir = await mkdtemp(path.join(tmpdir(), "eng-oc-check-"));
  try {
    const [workDir, homeDir, configDir] = ["work", "home", "config"].map((d) => path.join(dir, d)) as [string, string, string];
    for (const d of [workDir, homeDir, configDir]) await mkdir(d);
    await writeFile(path.join(workDir, "picture.png"), twoColourPng(left, right));
    const env = openCodeEnv({ base, program, homeDir, configDir, config: openCodeConfig({ maxTurns: 4 }) });
    const reader = createOpenCodeReader();
    await new Promise<void>((resolve) => {
      const child = spawn(program.bin, openCodeArgs({ model, sessionId: null }), { cwd: workDir, env: env as NodeJS.ProcessEnv, shell: false, stdio: ["pipe", "pipe", "ignore"] });
      let buf = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), 90_000);
      child.stdout.on("data", (c: Buffer) => {
        buf += c.toString("utf8");
        const lines = buf.split("\n");
        buf = lines.pop()!;
        for (const l of lines) reader.push(l);
      });
      child.on("error", () => undefined);
      child.on("close", () => {
        clearTimeout(timer);
        resolve();
      });
      child.stdin.on("error", () => undefined);
      child.stdin.end("Open picture.png with the read tool. It has two halves of one colour each (red, green, blue or yellow). Answer exactly: LEFT=<colour> RIGHT=<colour>. If you cannot see the picture, answer CANNOT SEE.");
    });
    const { text, error } = reader.state();
    return error || !text ? { sees: null, error } : { sees: sawColours(text, left, right) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
