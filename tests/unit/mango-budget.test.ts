import { describe, expect, it } from "vitest";
import { createMeter, noRoomToReload, overLimit, SEARCH_USD, usdOf } from "@/server/mango/budget";

const U = (over: Record<string, unknown> = {}) => ({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...over });

describe("usdOf", () => {
  it("prices the terminal microwave film as measured: $1.78", () => {
    expect(usdOf("claude-sonnet-5-5", U({ input_tokens: 56, output_tokens: 69_663, cache_read_input_tokens: 3_165_127, cache_creation_input_tokens: 191_670 }))).toBeCloseTo(1.78, 2);
  });
  it("matches Claude Code's own figure for the first in-app film's look run: $1.569", () => {
    expect(usdOf("claude-sonnet-5-5", U({ input_tokens: 30, output_tokens: 71_851, cache_read_input_tokens: 1_538_130, cache_creation_input_tokens: 174_153 }))).toBeCloseTo(1.568995, 5);
  });
  it("knows no price for another model, and haiku's long-prompt rate", () => {
    expect(usdOf("claude-unknown-9", U({ output_tokens: 1 }))).toBeNull();
    expect(usdOf("claude-haiku-5-5", U({ input_tokens: 200_000 }))).toBeCloseTo(0.1, 6);
    expect(usdOf("claude-haiku-5-5", U({ input_tokens: 100_000 }))).toBeCloseTo(0.01, 6);
  });
});

describe("the rupee stop", () => {
  const meter = (spentUsd = 0) => createMeter({ stopInr: 400, rate: 100, spentUsd }); // stop at $4
  const msg = (id: string, usage: Record<string, unknown>, chars = 0, model = "claude-sonnet-5-5") => ({ id, model, usage: U(usage), chars });

  it("counts each message once (its latest figures) and stops past the limit, saying the amount", () => {
    const m = meter();
    expect(m.watch(msg("a", { output_tokens: 100_000 }))).toBeNull(); // $1
    expect(m.watch(msg("a", { output_tokens: 150_000 }))).toBeNull(); // $1.50, not $2.50
    expect(m.usd()).toBeCloseTo(1.5, 6);
    expect(m.watch(msg("b", { output_tokens: 260_000 }))).toBe("Stopped: this film reached about ₹410, over its ₹400 limit.");
  });
  it("never counts a reply downwards when a later line repeats its starting figures", () => {
    const m = meter();
    m.watch(msg("a", { output_tokens: 150_000 }));
    m.watch(msg("a", { output_tokens: 3 }));
    expect(m.usd()).toBeCloseTo(1.5, 6);
  });
  it("counts each built-in search: its own AI call and fee never appear in the live reply figures", () => {
    const m = meter();
    expect(m.watch({ id: "search-1", model: "web-search", usage: {}, chars: 0, searches: 2 })).toBeNull();
    expect(m.usd()).toBeCloseTo(2 * SEARCH_USD, 6);
    expect(SEARCH_USD).toBeGreaterThan(0.0121431); // what one search really cost in the measured run
    expect(meter(3.999).watch({ id: "search-1", model: "web-search", usage: {}, chars: 0, searches: 1 })).toMatch(/over its ₹400 limit/);
  });
  it("includes what earlier steps spent", () => {
    expect(meter(3.9).watch(msg("a", { output_tokens: 20_000 }))).toMatch(/₹410/);
  });
  it("counts what was written even before Claude reports it", () => {
    const m = meter();
    m.watch(msg("a", { output_tokens: 1 }, 400_000)); // about 100k tokens of text
    expect(m.usd()).toBeCloseTo(1.0, 2);
  });
  it("stops on a model it has no price for, but not on Claude Code's own placeholder", () => {
    expect(meter().watch(msg("s", {}, 0, "<synthetic>"))).toBeNull();
    expect(meter().watch(msg("a", { output_tokens: 1 }, 0, "claude-new-1"))).toBe("Stopped: the app has no price for the model claude-new-1, so it cannot hold the rupee limit.");
  });
});

describe("overLimit, before a run starts", () => {
  it("refuses a film already over its limit, with the message the Allow-more button looks for", () => {
    expect(overLimit(5, 95, 400)).toBe("Stopped: this film reached about ₹475, over its ₹400 limit.");
    expect(overLimit(4, 95, 400)).toBeNull();
    expect(overLimit(4, 95, 500)).toBeNull();
  });
});

describe("reloading a film's chat", () => {
  const reply = (id: string, read: number, write: number) => ({ id, model: "claude-sonnet-5-5", usage: { input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: write }, chars: 0 });

  it("prices writing the whole of the latest reply's chat again", () => {
    const m = createMeter({ rate: 95.05, spentUsd: 0, stopInr: 5000 });
    expect(m.reloadUsd()).toBeNull();
    m.watch(reply("a", 0, 100_000));
    m.watch(reply("b", 340_000, 6_000));
    m.watch({ id: "s", model: "claude-sonnet-5-5", usage: {}, chars: 0, searches: 1 });
    expect(m.reloadUsd()).toBeCloseTo(1.384, 3); // 346,000 tokens at $4 a million
  });

  it("refuses a run when the room left is smaller than the reload (the ₹130 restart that drew nothing)", () => {
    expect(noRoomToReload(505 / 95.05, 1.384, 95.05, 605)).toContain("over its ₹605 limit");
    expect(noRoomToReload(505 / 95.05, 1.384, 95.05, 737)).toContain("Allow more first"); // doubled estimate (₹263) + ₹40 work room
    expect(noRoomToReload(505 / 95.05, 1.384, 95.05, 810)).toBeNull();
    expect(noRoomToReload(505 / 95.05, undefined, 95.05, 605)).toBeNull(); // a film saved before this was counted
  });
});
