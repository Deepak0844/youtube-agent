import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain Node module, run on the Mac without a build
import { costUsd, readSessionCost } from "../../helper/cost.mjs";

const line = (id: string, model: string, usage: object) => JSON.stringify({ type: "assistant", message: { id, model, usage } });
const M = 1_000_000;

describe("lemo session cost", () => {
  it("counts each message once, keeping its last line", () => {
    const lines = [line("a", "claude-sonnet-5-5", { input_tokens: M, output_tokens: 10 }), line("a", "claude-sonnet-5-5", { input_tokens: M, output_tokens: M })];
    expect(costUsd(lines)).toEqual({ usd: 12, unknownModel: null });
  });
  it("prices cache reads and both write lengths; an unsplit write counts as one hour", () => {
    expect(costUsd([line("a", "claude-opus-5-5", { cache_read_input_tokens: M, cache_creation: { ephemeral_5m_input_tokens: M, ephemeral_1h_input_tokens: M } })]).usd).toBeCloseTo(0.2 + 5 + 8);
    expect(costUsd([line("a", "claude-sonnet-5-5", { cache_creation_input_tokens: M })]).usd).toBe(4);
  });
  it("says unknown for a model with no price, and skips half-written lines and other entries", () => {
    expect(costUsd([line("a", "claude-x", { input_tokens: 1 })])).toEqual({ usd: null, unknownModel: "claude-x" });
    expect(costUsd(['{"type":"user"}', '{"type":"assi', line("s", "<synthetic>", {}), line("a", "claude-sonnet-5-5", { output_tokens: M })]).usd).toBe(10);
  });
  it("reads the session file and its subagent files", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cost-"));
    const project = path.join(dir, "-Users-x-films");
    mkdirSync(path.join(project, "s1", "subagents"), { recursive: true });
    writeFileSync(path.join(project, "s1.jsonl"), line("a", "claude-sonnet-5-5", { output_tokens: M }));
    writeFileSync(path.join(project, "s1", "subagents", "agent-1.jsonl"), line("b", "claude-sonnet-5-5", { output_tokens: M }));
    expect(await readSessionCost(dir, "s1")).toEqual({ usd: 20, unknownModel: null });
    expect(await readSessionCost(dir, "other")).toEqual({ usd: 0, unknownModel: null });
    rmSync(dir, { recursive: true, force: true });
  });
});
