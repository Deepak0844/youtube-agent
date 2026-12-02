import { describe, expect, it } from "vitest";
import { FORMULAS, HOOK_FLOOR, hookMaxWords, rankHooks, scoreHook } from "@/server/core/hooks/score";

// The first narration lines of the 6 explainer winners studied on 2026-12-02, and openers no one should use.
const WINNERS = [
  "If you put stones across a stream, the water should stop, but it just runs through the gaps.",
  "If you dig a hole in your yard and hide inside, you have a bunker.",
  "If you put a wheel in a stream next to your house, you have a power grid.",
  "If you put a solar panel on your roof and connect a light bulb, congratulations, you've got solar power.",
  "If you hang a rope over a branch, you have a crane, but the branch snaps.",
  "Both of these cables fit your phone, but one costs a few dollars and the other costs 70. Why?",
];
const WEAK = ["In this video I'm going to talk about locks.", "Hey guys welcome back to the channel", "Today we look at something amazing", "Let me tell you a story", "This is a video about locks"];

describe("hook scorer", () => {
  it("scores every winner at or above the floor and every weak opener below it", () => {
    for (const h of WINNERS) expect(scoreHook(h, { maxWords: hookMaxWords("en") }).score, h).toBeGreaterThanOrEqual(HOOK_FLOOR);
    for (const h of WEAK) expect(scoreHook(h, { maxWords: hookMaxWords("en") }).score, h).toBeLessThan(HOOK_FLOOR);
  });
  it("has the skill's 21 formulas plus the invention ladder, and classifies a ladder hook as one", () => {
    expect(FORMULAS).toHaveLength(22);
    expect(scoreHook(WINNERS[0]!).formulaId).toBe("invention-ladder");
    expect(scoreHook(WINNERS[4]!).formulaId).toBe("invention-ladder");
  });
  it("gives a score for any string and never throws, including Tamil and empty text", () => {
    for (const t of ["", "   ", "நீங்கள் ஒரு கதவை அடைத்தால், உங்களிடம் பூட்டு இருக்கிறது.", "!!!"]) {
      const s = scoreHook(t);
      expect(Number.isInteger(s.score) && s.score >= 0 && s.score <= 100).toBe(true);
    }
  });
  it("ranks best first and keeps the model's order for equal scores", () => {
    const r = rankHooks([{ textEn: "Hey guys welcome back" }, { textEn: WINNERS[1]! }, { textEn: "Hey guys welcome back" }].map((h, i) => ({ ...h, i })));
    expect(r.map((x) => x.i)).toEqual([1, 0, 2]);
  });
  it("keeps the skill's own 9 to 24 word band when no limit is given", () => {
    expect(scoreHook("one two three four five six seven eight nine").props.BREVITY).toBe(100);
    expect(scoreHook("one two three four five six seven eight").props.BREVITY).toBe(89);
  });
  it("allows fewer words for a slower language", () => {
    expect(hookMaxWords("ta")).toBeLessThan(hookMaxWords("en"));
  });
});
