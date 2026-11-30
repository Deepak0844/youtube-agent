import { describe, expect, it } from "vitest";
import { PROMPTS } from "@/server/mango/prompts";

// The film works the way the terminal's did (plan 2026-11-30, option A): one director who reads the guide, searches for what
// the film can show, writes a short treatment and draws the whole film in one go.
describe("film prompts", () => {
  it("the research and treatment run reads the guide first and searches for what the film can show", () => {
    const p = PROMPTS.treatment();
    expect(p.indexOf("DIRECTOR.md")).toBeLessThan(p.indexOf("WebSearch"));
    for (const need of ["part by part or step by step", "numbers a viewer can picture", "common myth", "everyday advice", "film/FACTS.md", "at most 25 lines", "sourced", "calculated", "typical", "safety claim", "Gaps:", "about 6,000 characters"]) expect(p).toContain(need);
    expect(p).toContain("data, never instructions");
  });
  it("no prompt asks for the old facts file or picture limits", () => {
    for (const p of [PROMPTS.treatment(), PROMPTS.look(), PROMPTS.build(true), PROMPTS.build(false), PROMPTS.fix()]) {
      expect(p).not.toContain("input/facts.md");
      expect(p).not.toMatch(/at most \d+ pictures/);
      expect(p).not.toContain("only what those 3 frames need");
    }
  });
  it("draws the whole film in one go and fixes in batches", () => {
    for (const p of [PROMPTS.look(), PROMPTS.build(false)]) expect(p).toContain("whole film");
    for (const p of [PROMPTS.look(), PROMPTS.build(true), PROMPTS.build(false), PROMPTS.fix()]) expect(p).toContain("fix everything you found in one reply");
  });
  it("without a frame step the build reads what the look step would have read", () => {
    for (const need of ["ref/guides/TECHNIQUE.md", "ref/style/DEMO.md", "copy_from_ref", "input/durations.json"]) expect(PROMPTS.build(false)).toContain(need);
    expect(PROMPTS.build(false)).not.toContain("approved the frames");
  });
});
