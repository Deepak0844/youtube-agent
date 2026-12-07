import { describe, expect, it } from "vitest";
import { labelsSection, parseLabels, translationProblems } from "@/server/mango/translation-check";
import { warpAnchors } from "@/server/mango/warp";

// A language version must keep every line and label id of its main film: the drawing code is keyed to them.

const src = [{ id: "n01", text: "Hello." }, { id: "n02", text: "Bye." }];
const texts = { tap: "Tap", pump: "Pump" };

describe("translationProblems", () => {
  it("has none when every line id and label id is kept, in order", () => {
    expect(translationProblems(src, [{ id: "n01", text: "வணக்கம்." }, { id: "n02", text: "போயிட்டு வரேன்." }], texts, { tap: "குழாய்", pump: "பம்ப்" })).toEqual([]);
  });
  it("names a missing, added or reordered line", () => {
    expect(translationProblems(src, [{ id: "n01", text: "a" }], texts, texts)).toEqual(["The lines must be exactly n01, n02 in this order; you wrote n01."]);
    expect(translationProblems(src, [{ id: "n02", text: "a" }, { id: "n01", text: "b" }], texts, texts)).toHaveLength(1);
    expect(translationProblems(src, [{ id: "n01", text: "a" }, { id: "n02", text: "b" }, { id: "n03", text: "c" }], texts, texts)).toHaveLength(1);
  });
  it("names a missing or added label", () => {
    expect(translationProblems(src, src, texts, { tap: "x" })).toEqual(["film/labels.json must have exactly these labels: pump, tap; it is missing pump."]);
    expect(translationProblems(src, src, texts, { tap: "x", pump: "y", valve: "z" })).toEqual(["film/labels.json must have exactly these labels: pump, tap; it has valve that the film does not have."]);
  });
  it("refuses an empty label", () => {
    expect(translationProblems(src, src, texts, { tap: " ", pump: "y" })).toEqual(["The label tap is empty."]);
  });
});

describe("parseLabels", () => {
  it("reads an object of strings and nothing else", () => {
    expect(parseLabels('{"tap":"குழாய்"}')).toEqual({ tap: "குழாய்" });
    expect(parseLabels("{}")).toEqual({});
    for (const bad of ["nope", "[]", '{"tap":3}', '{"tap":"' + "x".repeat(201) + '"}', "null"]) expect(parseLabels(bad)).toBeNull();
  });
});

describe("labelsSection", () => {
  it("lists the labels so that the owner approves them with the plan", () => {
    expect(labelsSection({ tap: "குழாய்", pump: "பம்ப்" })).toBe("## On-screen labels (translated)\n- pump: பம்ப்\n- tap: குழாய்");
    expect(labelsSection({})).toBe("## On-screen labels (translated)\n(none)");
  });
});

describe("warpAnchors", () => {
  // Two lines in the main film start at 1 s and 4 s; the new voice says them in 6 s and 2 s.
  const old = { oldStarts: { n01: 1, n02: 4 }, oldLengths: { n01: 2.5, n02: 2 }, oldDur: 8 };
  it("moves each line's start to where the new voice starts it, keeping the old gap between lines", () => {
    // gap after n01 is 4 - 1 - 2.5 = 0.5 s; the new second line starts 6 + 0.5 s after the first
    expect(warpAnchors({ ...old, newLengths: { n01: 6, n02: 2 } })).toEqual([[0, 0], [1, 1], [7.5, 4], [9.5, 6], [11.5, 8]]);
  });
  it("is the identity when the new voice is as long as the old one", () => {
    expect(warpAnchors({ ...old, newLengths: { n01: 2.5, n02: 2 } })).toEqual([[0, 0], [1, 1], [4, 4], [6, 6], [8, 8]]);
  });
  it("never lets two lines start together, even when the old lines overlapped", () => {
    const a = warpAnchors({ oldStarts: { n01: 1, n02: 2 }, oldLengths: { n01: 3, n02: 1 }, newLengths: { n01: 3, n02: 1 }, oldDur: 6 });
    for (let i = 1; i < a.length; i++) {
      expect(a[i]![0]).toBeGreaterThan(a[i - 1]![0]);
      expect(a[i]![1]).toBeGreaterThan(a[i - 1]![1]);
    }
  });
  it("refuses a line that the new voice does not have", () => {
    expect(() => warpAnchors({ ...old, newLengths: { n01: 6 } })).toThrow("The new voice has no line n02.");
  });
});
