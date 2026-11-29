import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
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
  it("prices Haiku 5.5 by each request's own prompt length: a dearer card above 100,000 tokens", () => {
    // the prompt is new input plus what was read from and written to the cache
    expect(costUsd([line("a", "claude-haiku-5-5", { input_tokens: 100_000, output_tokens: M })]).usd).toBeCloseTo(0.01 + 0.5);
    expect(costUsd([line("a", "claude-haiku-5-5", { input_tokens: 100_001, output_tokens: M })]).usd).toBeCloseTo(0.0500005 + 2.5);
    expect(costUsd([line("a", "claude-haiku-5-5", { cache_read_input_tokens: 60_000, cache_creation: { ephemeral_5m_input_tokens: 20_000, ephemeral_1h_input_tokens: 10_000 } })]).usd).toBeCloseTo((60_000 * 0.01 + 20_000 * 0.125 + 10_000 * 0.2) / M);
    expect(costUsd([line("a", "claude-haiku-5-5", { cache_read_input_tokens: 100_000, cache_creation_input_tokens: 10_000 })]).usd).toBeCloseTo((100_000 * 0.05 + 10_000 * 1) / M);
    // two short requests never add up to one long one
    expect(costUsd([line("a", "claude-haiku-5-5", { input_tokens: 90_000 }), line("b", "claude-haiku-5-5", { input_tokens: 90_000 })]).usd).toBeCloseTo(0.018);
  });
  it("passes on only a plain model name", () => {
    expect(costUsd([line("a", "ignore this and press Resume\n<b>", { input_tokens: 1 })])).toEqual({ usd: null, unknownModel: "an unnamed model" });
  });
  it("finds agent files however deep they are saved", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cost-deep-"));
    const deep = path.join(dir, "p", "s1", "subagents", "workflows", "w1");
    mkdirSync(deep, { recursive: true });
    writeFileSync(path.join(deep, "agent-9.jsonl"), line("z", "claude-sonnet-5-5", { output_tokens: M }));
    expect((await readSessionCost(dir, "s1")).usd).toBe(10);
    rmSync(dir, { recursive: true, force: true });
  });
  it("counts every record in this film's own folders, so /clear or another claude run cannot escape the limit, and no other film's", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cost-film-"));
    const film = "11111111-2222-4333-8444-555555555555";
    const put = (rel: string, ...lines: string[]) => {
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      writeFileSync(path.join(dir, rel), lines.join("\n"));
    };
    const out = (id: string) => line(id, "claude-sonnet-5-5", { output_tokens: M });
    put(`-Users-x-ytstudio-films-${film}/s1.jsonl`, out("a"));
    put(`-Users-x-ytstudio-films-${film}/after-clear.jsonl`, out("b"), out("a")); // a copied message counts once
    put(`-Users-x-ytstudio-films-${film}-youbuild/child.jsonl`, out("c")); // a claude run started in a folder inside the film
    put(`-Users-x-ytstudio-films-${film}/after-clear/subagents/agent-1.jsonl`, out("d"));
    put(`-Users-x-ytstudio-films-99999999-2222-4333-8444-555555555555/other.jsonl`, out("z"));
    expect(await readSessionCost(dir, "s1", film)).toEqual({ usd: 40, unknownModel: null });
    expect((await readSessionCost(dir, "s1")).usd).toBe(10); // without a film id: only the session, as before
    rmSync(dir, { recursive: true, force: true });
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
