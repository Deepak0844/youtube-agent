import { describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { longWordRange } from "@/server/core/long-form";
import { evaluateQa } from "@/server/core/qa";
import { validateScript } from "@/server/core/script-contract";

describe("the long script contract", () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
  const script = (n: number) => ({ title: "T", narration: words(n), beats: [{ id: "c1_b1" }, { id: "c1_b2" }], evidence: [{ text: "a", kind: "computed", method: "m" }] });
  it("takes its word range from the chosen minutes, and a short keeps its own range", () => {
    const { min, max } = longWordRange("en", { min: 3, max: 8 });
    expect(validateScript(script(min), "en", "long", { kind: "collage", longWords: { min, max } }).ok).toBe(true);
    expect(validateScript(script(min - 1), "en", "long", { kind: "collage", longWords: { min, max } })).toMatchObject({ ok: false });
    expect(validateScript(script(max + 1), "en", "long", { kind: "collage", longWords: { min, max } })).toMatchObject({ ok: false });
    expect(validateScript(script(500), "en", "short", { kind: "collage" })).toMatchObject({ ok: false }); // a short is still 60-150 words
  });
  it("still refuses a call-to-action ending", () => {
    const { min, max } = longWordRange("en", { min: 3, max: 8 });
    const s = { ...script(min), narration: `${words(min)} Subscribe for more.` };
    expect(validateScript(s, "en", "long", { kind: "collage", longWords: { min, max } })).toMatchObject({ ok: false });
  });
});

describe("QA uses the long bounds for a long video", () => {
  const cfg = buildEngineConfig(new Map()).qa;
  const probe = (over: Partial<Parameters<typeof evaluateQa>[0]> = {}) => ({ width: 1920, height: 1080, durationS: 400, hasAudio: true, meanDb: -20, peakDb: -1, loopDiff: null, ...over });
  it("1920x1080 and a length inside the long seconds pass as long, and fail as short", () => {
    expect(evaluateQa(probe(), cfg, { expectAudio: true, format: "long" }).pass).toBe(true);
    const asShort = evaluateQa(probe(), cfg, { expectAudio: true, format: "short" });
    expect(asShort.pass).toBe(false);
    expect(asShort.checks.filter((c) => !c.ok).map((c) => c.id).sort()).toEqual(["duration", "size"]);
  });
  it("a portrait or too-short file fails as long", () => {
    expect(evaluateQa(probe({ width: 1080, height: 1920 }), cfg, { expectAudio: true, format: "long" }).checks.find((c) => c.id === "size")!.ok).toBe(false);
    expect(evaluateQa(probe({ durationS: cfg.long.minS - 30 }), cfg, { expectAudio: true, format: "long" }).checks.find((c) => c.id === "duration")!.ok).toBe(false);
  });
});

describe("long drafts: beat length and output size", () => {
  const long = { min: 3, max: 8 };
  const n = (k: number) => Array.from({ length: k }, (_, i) => `w${i}`).join(" ");
  const body = (beatWords: number) => {
    const { min } = longWordRange("en", long);
    return { title: "T", narration: n(min + 10), beats: [{ id: "c1_b1", text: n(beatWords) }], evidence: [{ text: "a", kind: "computed", method: "m" }] };
  };
  const opts = { longWords: longWordRange("en", long), requireEvidence: true };
  it("refuses a beat too long to fit one scene, one picture per beat", () => {
    const r = validateScript(body(80), "en", "long", opts);
    expect(r.ok === false && r.problems.join(" ")).toMatch(/beat 1 \(80 words\) too long/);
  });
  it("accepts a beat of normal length", () => {
    const r = validateScript(body(30), "en", "long", opts);
    expect(r.ok || r.problems.join(" ")).toBe(true);
  });
});
