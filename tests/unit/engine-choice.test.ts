import { describe, expect, it } from "vitest";
import { buildEngineConfig, engineFor } from "@/server/core/engine-config";
import { SETTINGS } from "@/server/core/settings-registry";
import { createMeter } from "@/server/mango/budget";

// Which engine and model each film step runs on (ADR 0016), and the rupee meter on OpenCode's own costs.

describe("engineFor", () => {
  it("uses Claude Code for every step by default", () => {
    const c = buildEngineConfig(new Map());
    for (const step of ["treatment", "look", "build", "fix"]) expect(engineFor(c.engine, step).runner).toBe("claude_code");
    expect(engineFor(c.engine, "build").model).toBe("claude-sonnet-5-5");
    expect(engineFor(c.engine, "build", "anything-3d").model).toBe("claude-sonnet-5-5");
    expect(engineFor(c.engine, "treatment", "anything-3d").model).toBe("claude-sonnet-5-5");
  });
  it("research and drawing are chosen apart", () => {
    const c = buildEngineConfig(new Map([["engine.build_runner", "opencode"]]));
    expect(engineFor(c.engine, "treatment")).toEqual({ runner: "claude_code", model: "claude-sonnet-5-5" });
    for (const step of ["look", "build", "fix"]) expect(engineFor(c.engine, step)).toEqual({ runner: "opencode", model: "opencode/mimo-v2.6-flash-free" });
    const r = buildEngineConfig(new Map([["engine.research_runner", "opencode"]]));
    expect(engineFor(r.engine, "treatment")).toEqual({ runner: "opencode", model: "opencode/big-pickle" });
  });
  it("refuses a model that is not provider/model", () => {
    for (const bad of ["--auto", "big-pickle", "a/b c"]) expect(SETTINGS["engine.opencode_build_model"].schema.safeParse(bad).success).toBe(false);
  });
});

describe("the film meter with OpenCode's costs", () => {
  const reply = (costUsd: number | null) => ({ id: "a", model: "opencode/x-free", usage: {}, chars: 5000, costUsd });
  it("takes the reported cost: nothing for a free model", () => {
    const m = createMeter({ rate: 100, spentUsd: 0, stopInr: 10 });
    expect(m.watch(reply(0))).toBeNull();
    expect(m.usd()).toBe(0);
  });
  it("stops over the limit on a paid model", () => {
    expect(createMeter({ rate: 100, spentUsd: 0, stopInr: 10 }).watch(reply(0.5))).toContain("over its ₹10 limit");
  });
  it("stops when no cost is reported, never treating it as free", () => {
    expect(createMeter({ rate: 100, spentUsd: 0 }).watch(reply(null))).toContain("no price");
  });
});
