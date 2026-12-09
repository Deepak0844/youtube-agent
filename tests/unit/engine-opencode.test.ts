import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findOpenCode, listOpenCodeModels, noAnswer, openCodeArgs, openCodeConfig, openCodeEnv, sawColours, twoColourPng, type OpenCodeProgram } from "@/server/engine/opencode";

// The locked OpenCode setup (ADR 0016): every rule here was probed on OpenCode 2.4.1 (2026-12-08).

const server = { command: "/usr/bin/node", args: ["/app/relay.mjs"], env: { ENGINE_SOCK: "/s", ENGINE_TOKEN: "t" } };
const program: OpenCodeProgram = { bin: "/x/opencode", version: "2.4.1", dataHome: "/h/.local/share", cacheHome: "/h/.cache", stateHome: "/h/.local/state" };

describe("openCodeConfig", () => {
  it("denies everything first, then allows only the folder and the app's tools", () => {
    const c = openCodeConfig({ maxTurns: 40, server }) as { agents: { film: { mode: string; steps: number; permissions: Array<{ action: string; resource: string; effect: string }> } }; mcp: unknown };
    expect(c.agents.film.permissions.map((p) => `${p.effect} ${p.action} ${p.resource}`)).toEqual([
      "deny * *",
      "allow read *", "allow glob *", "allow grep *", "allow edit *",
      "deny edit .opencode/*", "deny edit opencode.json*", "deny edit .claude/*", "deny edit ref/*", "deny edit input/*", "deny edit /*", "deny edit ?:*",
      "allow engine_* *",
      "deny external_directory *",
    ]);
    expect(c.agents.film).toMatchObject({ mode: "primary", steps: 40 });
    expect(c.mcp).toEqual({ servers: { engine: { type: "local", command: ["/usr/bin/node", "/app/relay.mjs"], environment: server.env, codemode: false } } });
  });
});

describe("openCodeEnv", () => {
  it("holds only the allowed names, with an empty HOME and no secrets", () => {
    const env = openCodeEnv({ base: { PATH: "/bin", LANG: "C", TERM: "dumb", USER: "u", HOME: "/Users/me", DATABASE_URL: "x", ANTHROPIC_API_KEY: "k", OPENCODE_SERVER_PASSWORD: "p" }, program, homeDir: "/run/oc-home", configDir: "/run/oc-config", config: { a: 1 } });
    expect(env).toEqual({
      PATH: "/bin", LANG: "C", TERM: "dumb", USER: "u", HOME: "/run/oc-home",
      XDG_DATA_HOME: "/h/.local/share", XDG_CACHE_HOME: "/h/.cache", XDG_STATE_HOME: "/h/.local/state",
      OPENCODE_CONFIG_DIR: "/run/oc-config", OPENCODE_DISABLE_PROJECT_CONFIG: "1", OPENCODE_DISABLE_CLAUDE_CODE: "1", OPENCODE_CONFIG_CONTENT: '{"a":1}',
    });
  });
});

describe("openCodeArgs", () => {
  it("runs privately, never auto-approves, and continues only a saved session", () => {
    const first = openCodeArgs({ model: "opencode/big-pickle", sessionId: null });
    expect(first).toEqual(["--standalone", "run", "--archived", "--agent", "film", "-m", "opencode/big-pickle", "--format", "json"]);
    expect(openCodeArgs({ model: "opencode/big-pickle", sessionId: "ses_abc" }).slice(-2)).toEqual(["-s", "ses_abc"]);
  });
  it("refuses a model that is not provider/model", () => {
    for (const bad of ["--auto", "big-pickle", "a/b c", "-x/y"]) expect(() => openCodeArgs({ model: bad, sessionId: null })).toThrow("model");
  });
});

describe("findOpenCode", () => {
  let home: string;
  beforeEach(async () => { home = await mkdtemp(path.join(tmpdir(), "oc-find-")); });
  afterEach(async () => { await rm(home, { recursive: true, force: true }); });
  const place = async (file: string) => { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, ""); await chmod(file, 0o755); return file; };
  const desktop = (v: string) => path.join(home, "Library", "Application Support", "ai.opencode.desktop", "cli", `${v}-arm64`, "opencode-cli");
  // The fake reports the version of the folder it sits in, so the test can tell which program was picked.
  const run = async (bin: string, args: string[]) => args[0] === "--version"
    ? `opencode v${/cli\/([0-9.]+)-/.exec(bin)?.[1] ?? (bin.includes("/old/") ? "1.19.6" : "2.4.1")}\n`
    : "home       /h\ndata       /h/.local/share/opencode\ncache      /h/.cache/opencode\nstate      /h/.local/state/opencode\n";
  const find = (over: Partial<Parameters<typeof findOpenCode>[0]> = {}) => findOpenCode({ override: "", platform: "darwin", home, pathEnv: "", run, ...over });

  it("picks the newest desktop version by number", async () => {
    await place(desktop("2.4.1"));
    const newest = await place(desktop("2.10.0"));
    expect(await find()).toEqual({ bin: newest, version: "2.10.0", dataHome: "/h/.local/share", cacheHome: "/h/.cache", stateHome: "/h/.local/state" });
  });
  it("uses the typed path first, and the PATH when there is no desktop app", async () => {
    await place(desktop("2.4.1"));
    const mine = await place(path.join(home, "mine", "opencode"));
    expect((await find({ override: mine }))!.bin).toBe(mine);
    const onPath = await place(path.join(home, "bin", "opencode"));
    expect((await find({ platform: "linux", pathEnv: path.join(home, "bin") }))!.bin).toBe(onPath);
  });
  it("refuses version 1 and returns null when there is nothing", async () => {
    await place(path.join(home, "old", "opencode"));
    expect(await find({ platform: "linux", pathEnv: path.join(home, "old") })).toBeNull();
    expect(await find({ platform: "linux", pathEnv: path.join(home, "nothing") })).toBeNull();
  });
});

describe("picture check", () => {
  it("passes only the answer that names both halves", () => {
    expect(sawColours("LEFT=green RIGHT=yellow", "green", "yellow")).toBe(true);
    expect(sawColours("Sure. left = Green, right = YELLOW.", "green", "yellow")).toBe(true);
    for (const wrong of ["CANNOT SEE", "LEFT=yellow RIGHT=green", "LEFT=green RIGHT=blue", ""]) expect(sawColours(wrong, "green", "yellow"), wrong).toBe(false);
  });
  it("draws a PNG", () => {
    expect(twoColourPng("red", "blue").subarray(1, 4).toString()).toBe("PNG");
  });
});

describe("listOpenCodeModels", () => {
  it("keeps only model ids", async () => {
    expect(await listOpenCodeModels(program, async () => "opencode/big-pickle\n\nError: nope\nopencode/mimo-v2.6-flash-free\n")).toEqual(["opencode/big-pickle", "opencode/mimo-v2.6-flash-free"]);
  });
});

describe("why a picture check got no answer", () => {
  const now = new Date("2026-12-08T20:59:22Z"); // 02:29 IST on 9 Dec
  const err = (over: object) => ({ type: "unknown", message: "", status: null, retryAfterMs: null, ...over });
  it("names the free limit and when to try again, in IST", () => {
    expect(noAnswer("opencode/x-free", err({ type: "provider.free-limit", status: 429, retryAfterMs: 13_612_000 }), now))
      .toBe("OpenCode refused opencode/x-free (free limit reached). Try again after 9 Dec, 6:17 am IST, or try another model.");
    expect(noAnswer("opencode/x-free", err({ status: 429 }), now)).toBe("OpenCode refused opencode/x-free (free limit reached). Try again later, or try another model.");
  });
  it("passes on what OpenCode says about the model", () => {
    expect(noAnswer("opencode/x-free", err({ type: "provider.invalid-request", message: "Model x-free has been deprecated. Use y-free instead." }), now))
      .toBe("OpenCode could not use opencode/x-free: Model x-free has been deprecated. Use y-free instead.");
  });
  it("says so when there is no reason", () => {
    expect(noAnswer("opencode/x-free", null, now)).toBe("opencode/x-free gave no answer. Try again later.");
    expect(noAnswer("opencode/x-free", err({}), now)).toBe("opencode/x-free gave no answer (unknown). Try again later.");
  });
});
