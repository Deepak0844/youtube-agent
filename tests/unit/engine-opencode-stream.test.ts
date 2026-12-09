import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createOpenCodeReader, type OcStep } from "@/server/engine/opencode-stream";

// Real OpenCode 2.4.1 output (free models, 2026-12-08), paths replaced.

const read = (name: string, onStep?: (s: OcStep) => void) => {
  const r = createOpenCodeReader(onStep);
  for (const line of readFileSync(path.resolve(`tests/fixtures/opencode/${name}.jsonl`), "utf8").split("\n")) r.push(line);
  return r.state();
};

describe("createOpenCodeReader", () => {
  it("reads text, tool calls, steps, tokens and cost", () => {
    const steps: OcStep[] = [];
    const s = read("tool-and-text", (x) => steps.push(x));
    expect(s.toolCalls).toEqual({ preview_frame: 1 });
    expect(s.text).toContain("red");
    expect(s.steps).toBe(2);
    expect(s.lastReason).toBe("stop");
    expect(s.usage).toEqual({ inputTokens: 5297, outputTokens: 167, cacheReadTokens: 0, cacheCreationTokens: 0, costUsdEquiv: 0 });
    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatchObject({ costUsd: 0, inputTokens: 2498, outputTokens: 77 });
    expect(s.error).toBeNull();
  });

  it("keeps the session id and cache reads of a continued session", () => {
    const s = read("session-continue");
    expect(s.sessionId).toMatch(/^ses_/);
    expect(s.text).toBe("PAPAYA-77");
    expect(s.usage.cacheReadTokens).toBe(1920);
  });

  it("reads the free-limit error with its wait", () => {
    expect(read("free-limit").error).toMatchObject({ type: "provider.free-limit", status: 429, retryAfterMs: 28827000 });
  });

  it("reads a model-unavailable error", () => {
    expect(read("unavailable").error).toMatchObject({ type: "provider.invalid-request", status: null, retryAfterMs: null });
  });

  it("ignores lines that are not events, and reports a missing cost as null", () => {
    const steps: OcStep[] = [];
    const r = createOpenCodeReader((x) => steps.push(x));
    r.push("not json");
    r.push("null");
    r.push(JSON.stringify({ type: "tool_use", sessionID: "ses_a", part: { tool: "read" } }));
    r.push(JSON.stringify({ type: "step_finish", part: { id: "p", reason: "stop", tokens: { input: 1, output: 2 } } }));
    expect(steps[0]!.costUsd).toBeNull();
    expect(r.state().toolCalls).toEqual({ other: 1 });
  });
});
