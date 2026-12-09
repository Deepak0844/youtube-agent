import { describe, expect, it } from "vitest";
import { findingsNotes, lineTimes, lookTimes, parseFindings, reviewPrompt } from "@/server/mango/review";

describe("director check helpers", () => {
  const L = lineTimes({ n02: 5, n01: 0 }, { n01: 4, n02: 3 });
  it("takes each line at its middle and near its end, in time order", () => {
    expect(L).toEqual([{ id: "n01", t: 2 }, { id: "n01", t: 3.6 }, { id: "n02", t: 6.5 }, { id: "n02", t: 7.7 }]);
  });
  it("reads a findings list, and anything else is not checked", () => {
    expect(parseFindings("[]")).toEqual([]);
    expect(parseFindings('```json\n[{"line":"n01","wrong":"a","show":"b"}]\n```')).toEqual([{ line: "n01", wrong: "a", show: "b" }]);
    for (const bad of ["looks fine", "[{}]", "", null, undefined]) expect(parseFindings(bad)).toBeNull();
  });
  it("writes the fault and what to show", () => {
    expect(findingsNotes([{ line: "n03", wrong: "no ferry", show: "a ferry" }])).toContain("n03: no ferry. Show: a ferry");
  });
  it("shows the opening, the ending and the picked moments in story order", () => {
    expect(lookTimes([6, 3, 3], L)).toEqual([2, 3, 6, 7.7]);
    expect(lookTimes([27.5, 12.4, 3.5], [])).toEqual([3.5, 12.4, 27.5]);
    expect(lookTimes([1, 2.5, 3, 4, 5, 6], L)).toHaveLength(6);
  });
  it("asks whether the problem could already be solved", () => {
    expect(reviewPrompt("a tunnel")).toMatch(/Topic: a tunnel[\s\S]*already solve the problem[\s\S]*JSON only/);
  });
  it("adds the realism checklist for Anything in 3D only", () => {
    const open = reviewPrompt("a kettle", "anything-3d");
    expect(open).toMatch(/one second/);
    expect(open).toMatch(/close cartoon face/);
    expect(open).toMatch(/spheres/);
    expect(open).toMatch(/JSON only/);
    expect(reviewPrompt("a kettle")).toBe(reviewPrompt("a kettle", "cartoon-world"));
    expect(reviewPrompt("a kettle")).not.toMatch(/spheres/);
  });
});
