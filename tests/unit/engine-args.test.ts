import { describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { SETTINGS, SAFETY_KEYS } from "@/server/core/settings-registry";
import { engineArgs } from "@/server/engine/args";

// The two Claude Code run kinds of the new video engine (ADR 0015, engine-core spec). The exact flags were probed against
// claude 2.1.207 with Claude started INSIDE work/: writes follow Edit(...) rules; .claude and ref are denied.
const flag = (args: string[], name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const list = (args: string[], name: string): string[] => (flag(args, name) ?? "").split(",").filter(Boolean);

describe("engineArgs", () => {
  it("research_args_use_engine_tools_not_builtin_web", () => {
    const a = engineArgs("research", { maxTurns: 40, mcpConfigPath: "/ws/mcp.json" });
    expect(list(a, "--tools")).toEqual(["Read", "Glob", "Grep", "Write", "Edit", "Skill", "mcp__engine__*"]);
    expect(list(a, "--tools")).not.toContain("Bash");
    expect(list(a, "--allowedTools")).toEqual(["Edit(./draft/**)", "Skill", "mcp__engine__*"]);
    expect(list(a, "--disallowedTools")).toEqual(expect.arrayContaining(["Bash", "WebSearch", "WebFetch", "Agent", "Task", "Edit(./.claude/**)", "Edit(./ref/**)", "Edit(./input/**)"]));
    expect(flag(a, "--mcp-config")).toBe("/ws/mcp.json");
    expect(a).toContain("--strict-mcp-config");
  });

  it("research_run_without_a_tools_server_is_refused", () => {
    expect(() => engineArgs("research", { maxTurns: 40 })).toThrow(/tools server/);
  });

  it("build_run_has_engine_tools_and_no_web_or_shell", () => {
    const a = engineArgs("build", { maxTurns: 80, mcpConfigPath: "/ws/mcp.json" });
    expect(list(a, "--tools")).toEqual(["Read", "Glob", "Grep", "Write", "Edit", "Skill", "mcp__engine__*"]);
    expect(list(a, "--allowedTools")).toEqual(["Edit(./**)", "Skill", "mcp__engine__*"]);
    expect(list(a, "--disallowedTools")).toEqual(expect.arrayContaining(["Bash", "WebSearch", "WebFetch", "Agent", "Task", "Edit(./.claude/**)", "Edit(./ref/**)", "Edit(./input/**)"]));
    expect(flag(a, "--mcp-config")).toBe("/ws/mcp.json");
    expect(a).toContain("--strict-mcp-config");
  });

  it("build_run_without_a_tools_server_is_refused", () => {
    expect(() => engineArgs("build", { maxTurns: 80 })).toThrow(/tools server/);
  });

  it("both_runs_are_headless_dontAsk_no_session", () => {
    for (const a of [engineArgs("research", { maxTurns: 40, mcpConfigPath: "/r.json" }), engineArgs("build", { maxTurns: 80, mcpConfigPath: "/m.json" })]) {
      expect(a.slice(0, 1)).toEqual(["-p"]);
      expect(flag(a, "--output-format")).toBe("stream-json");
      expect(a).toContain("--verbose");
      expect(flag(a, "--permission-mode")).toBe("dontAsk");
      expect(a).toContain("--no-session-persistence");
      expect(flag(a, "--setting-sources")).toBe("project");
      expect(a).not.toContain("--disable-slash-commands"); // it would switch the skills off too (probed)
    }
    expect(flag(engineArgs("build", { maxTurns: 80, mcpConfigPath: "/m.json" }), "--max-turns")).toBe("80");
  });

  it("adds a model only when one is named", () => {
    expect(engineArgs("research", { maxTurns: 1, mcpConfigPath: "/m.json" })).not.toContain("--model");
    expect(flag(engineArgs("research", { maxTurns: 1, mcpConfigPath: "/m.json", model: "claude-opus-5-5" }), "--model")).toBe("claude-opus-5-5");
    expect(engineArgs("research", { maxTurns: 1, mcpConfigPath: "/m.json", model: "default" })).not.toContain("--model");
  });
});

describe("film runs", () => {
  const ID = "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91";
  const base = { maxTurns: 150, mcpConfigPath: "/ws/mcp.json" };

  it("has only file tools and the engine tools: no shell, web, skills or helper agents", () => {
    const a = engineArgs("film", base);
    expect(list(a, "--tools")).toEqual(["Read", "Glob", "Grep", "Write", "Edit", "mcp__engine__*"]);
    expect(list(a, "--allowedTools")).toEqual(["Edit(./**)", "mcp__engine__*"]);
    expect(list(a, "--disallowedTools")).toEqual(expect.arrayContaining(["Bash", "Agent", "Task", "Skill", "WebSearch", "WebFetch", "Edit(./ref/**)", "Edit(./input/**)"]));
    expect(flag(a, "--permission-mode")).toBe("dontAsk");
    expect(a).toContain("--strict-mcp-config");
    expect(a).toContain("--no-session-persistence");
  });

  it("asks for live partial messages: without them the rupee stop never sees a reply's real output", () => {
    expect(engineArgs("film", base)).toContain("--include-partial-messages");
    for (const kind of ["research", "build"] as const) expect(engineArgs(kind, base)).not.toContain("--include-partial-messages");
  });

  it("gives built-in web search only when a film step asks, and never Claude's page reader", () => {
    const on = engineArgs("film", { ...base, search: true });
    expect(list(on, "--tools")).toContain("WebSearch");
    expect(list(on, "--allowedTools")).toContain("WebSearch");
    expect(list(on, "--disallowedTools")).not.toContain("WebSearch");
    expect(list(on, "--disallowedTools")).toEqual(expect.arrayContaining(["WebFetch", "Bash", "Agent"]));
    const off = engineArgs("film", base);
    expect(list(off, "--tools")).not.toContain("WebSearch");
    expect(list(off, "--disallowedTools")).toContain("WebSearch");
    for (const kind of ["research", "build"] as const) expect(() => engineArgs(kind, { ...base, search: true })).toThrow(/search/);
  });

  it("starts a named session, or resumes it, and passes model and effort", () => {
    const first = engineArgs("film", { ...base, session: { id: ID, resume: false }, effort: "medium", model: "claude-sonnet-5-5" });
    expect(flag(first, "--session-id")).toBe(ID);
    expect(first).not.toContain("--no-session-persistence");
    expect(first).not.toContain("--resume");
    expect(flag(first, "--effort")).toBe("medium");
    expect(flag(first, "--model")).toBe("claude-sonnet-5-5");
    const again = engineArgs("film", { ...base, session: { id: ID, resume: true } });
    expect(flag(again, "--resume")).toBe(ID);
    expect(again).not.toContain("--session-id");
    expect(again).not.toContain("--effort");
  });

  it("refuses a session id that is not a uuid (it becomes a command-line argument)", () => {
    for (const id of ["", "--dangerously-skip-permissions", "abc"]) expect(() => engineArgs("film", { ...base, session: { id, resume: true } }), id).toThrow(/session/);
  });

  it("leaves research and build runs as they were: nothing is saved", () => {
    for (const kind of ["research", "build"] as const) {
      const a = engineArgs(kind, base);
      expect(a).toContain("--no-session-persistence");
      expect(list(a, "--tools")).toContain("Skill");
    }
  });
});

describe("engine settings", () => {
  it("settings_defaults_match_spec", () => {
    expect(buildEngineConfig(new Map()).engine).toEqual({ enabled: false, buildTimeoutS: 2700, longBuildTimeoutS: 5400, maxTurns: 150, limitRetryS: 1800, model: "sonnet", researchRunner: "claude_code", buildRunner: "claude_code", openCodeResearchModel: "opencode/big-pickle", openCodeBuildModel: "opencode/mimo-v2.6-flash-free", openCodePath: "" });
    for (const k of ["engine.enabled", "engine.build_timeout_s", "engine.long_build_timeout_s", "engine.max_turns", "engine.limit_retry_s", "engine.model"]) {
      expect(Object.hasOwn(SETTINGS, k), k).toBe(true);
      expect(SAFETY_KEYS as string[], k).toContain(k);
    }
  });
  it("engine_model_is_sonnet_or_opus", () => {
    expect(buildEngineConfig(new Map<string, unknown>([["engine.model", "opus"]])).engine.model).toBe("opus");
    expect(() => buildEngineConfig(new Map<string, unknown>([["engine.model", "haiku"]]))).toThrow(/engine\.model/);
  });
  it("refuses an invalid stored switch or limit", () => {
    expect(() => buildEngineConfig(new Map([["engine.enabled", "yes"]]))).toThrow(/engine\.enabled/);
    expect(() => buildEngineConfig(new Map([["engine.build_timeout_s", 30]]))).toThrow(/engine\.build_timeout_s/);
  });
});
