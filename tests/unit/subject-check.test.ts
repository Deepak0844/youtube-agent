import { describe, expect, it } from "vitest";
import { subjectProblem } from "@/server/models/subject-check";

// The app's own check that a drawing really used the picked model: what the page reported about it, frame by frame.

const frame = (t: number, o: Partial<{ hidden: number[]; visibleShare: number; onScreen: number }> = {}) => ({ t, hidden: [], visibleShare: 1, onScreen: 0.3, ...o });

describe("subjectProblem", () => {
  it("passes a report where the model is shown", () => {
    expect(subjectProblem([frame(0), frame(1, { hidden: [3], visibleShare: 0.8 }), frame(2, { onScreen: 0.01 })])).toBeNull();
  });
  it("fails a missing, empty or unreadable report", () => {
    for (const r of [undefined, null, [], "x", [{ t: 0 }]]) expect(subjectProblem(r)).toBe("The film does not use the subject model you picked.");
  });
  it("fails more than one hidden piece", () => {
    expect(subjectProblem([frame(0), frame(1, { hidden: [2, 5] })])).toBe("More than one piece of the subject model is hidden.");
  });
  it("fails a mostly hidden model", () => {
    expect(subjectProblem([frame(0, { visibleShare: 0.69 })])).toBe("Most of the subject model is hidden.");
  });
  it("fails a model off screen in most frames", () => {
    expect(subjectProblem([frame(0), frame(1, { onScreen: 0.01 }), frame(2, { onScreen: 0 })])).toBe("The subject model is off screen in most frames.");
  });
});

describe("shots without the subject", () => {
  const with_ = { t: 1, hidden: [20], visibleShare: 0.98, onScreen: 0.4 };
  // The film's own code hid the whole model for this shot (found on film 317cd0a3: wheelbarrow and cement-grain shots).
  const away = { t: 2, hidden: [1, 2, 3, 20], visibleShare: 0, onScreen: 0 };
  it("a shot that leaves the whole model out is not counted as hiding its pieces", () => {
    expect(subjectProblem([with_, with_, away])).toBeNull();
  });
  it("still fails when the model is away in most frames, or in all of them", () => {
    expect(subjectProblem([with_, away, away])).toBe("The subject model is off screen in most frames.");
    expect(subjectProblem([away, away])).toBe("The subject model is off screen in most frames.");
  });
  it("still fails when pieces are hidden in a shot that shows the model", () => {
    expect(subjectProblem([with_, with_, { ...with_, hidden: [3, 20] }])).toBe("More than one piece of the subject model is hidden.");
  });
});
