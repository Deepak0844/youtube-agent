import { execFile } from "node:child_process";
import { access, readdir } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import type { McpServerSpec } from "./mcp/host";

// OpenCode as the second film engine (ADR 0016). The lock is the same as Claude Code's: only the run's work folder, no shell,
// no web, only the app's tools. All of it was probed on 2.4.1 (2026-12-08):
// - the config travels in the environment, so no file in or above work/ can change it;
// - HOME is an empty folder, else the owner's skills and CLAUDE.md are loaded; the XDG folders keep logins working;
// - `external_directory` is ALLOWED by default and must be denied; the worktree remover is only stopped by `edit /*`;
// - MCP "code mode" has its own fetch, so the app's tools are direct (`codemode: false`).

export interface OpenCodeProgram { bin: string; version: string; dataHome: string; cacheHome: string; stateHome: string }
export const OC_MODEL = /^[a-z0-9][a-z0-9._-]{0,40}\/[a-z0-9][a-z0-9._:-]{0,80}$/i;
type Runner = (bin: string, args: string[]) => Promise<string>;

const exec: Runner = (bin, args) =>
  new Promise((resolve, reject) => execFile(bin, args, { timeout: 30_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout))));

const rule = (effect: "allow" | "deny", action: string, resource = "*") => ({ action, resource, effect });

export function openCodeConfig(o: { maxTurns: number; server: McpServerSpec }): Record<string, unknown> {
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
    mcp: { servers: { engine: { type: "local", command: [o.server.command, ...o.server.args], environment: o.server.env, codemode: false } } },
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
