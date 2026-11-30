import { describe, expect, it } from "vitest";
import { PROMPTS, type FilmBrief } from "@/server/mango/prompts";
import { PICTURE_LIMITS } from "@/server/mango/tools";

const brief: FilmBrief = { topic: "How a microwave heats food", size: "1080x1920", seconds: [60, 90], lang: "en" };

// What the first in-app film showed (2026-11-30): thin facts made a thin film, and many pictures and a whole film drawn
// before approval made it dear. These pin the instructions that answer that.
describe("film prompts", () => {
  it("research asks for what a film needs, more than a bare list, and every fact still has a source", () => {
    const p = PROMPTS.research(brief);
    for (const need of ["how it works, step by step", "key numbers", "common myth", "in everyday use", "at most 20 lines", "source URL | the exact words", "calculated |"]) expect(p).toContain(need);
    expect(p).toContain("Only claims you saw in a fetched page");
  });
  it("the sample-frame step builds only what the frames need, and the build writes the rest", () => {
    expect(PROMPTS.look()).toContain("only what those 3 frames need");
    expect(PROMPTS.look()).not.toContain("as much of the film as you like");
    expect(PROMPTS.build()).toContain("every shot that is not written yet");
  });
  it("each drawing step is told its picture limit and to fix in batches", () => {
    for (const step of ["look", "build"] as const) {
      expect(PROMPTS[step]()).toContain(`at most ${PICTURE_LIMITS[step]} pictures`);
      expect(PROMPTS[step]()).toContain("fix everything you found in one batch");
    }
    expect(PROMPTS.fix()).toContain(`at most ${PICTURE_LIMITS.fix} pictures`);
  });
});
