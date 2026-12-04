import { describe, expect, it } from "vitest";
import { elbows, lengths, partOf } from "../../engine-kit/mango-world/kit/maths.js";

type P = [number, number, number];
const run: P[] = [[0, 0, 0], [0, 0, 1], [2, 0, 1]];

describe("a pipe run", () => {
  it("starts and ends where asked, with a rounded elbow between", () => {
    const { line, joints } = elbows(run, 0.2);
    expect(line[0]).toEqual([0, 0, 0]);
    expect(line.at(-1)).toEqual([2, 0, 1]);
    expect(line).not.toContainEqual([0, 0, 1]); // the sharp corner is gone
    expect(joints.map(([p]) => p)).toEqual([[0, 0, 0], [0, 0, 0.8], [0.2, 0, 1], [2, 0, 1]]);
  });
  it("shortens the elbow on a short stretch", () => {
    const { joints } = elbows([[0, 0, 0], [0, 0, 0.1], [2, 0, 0.1]], 0.2);
    expect(joints[1]![0][2]).toBeCloseTo(0.05);
  });
  it("grows from the start, always with the same number of points", () => {
    const { line } = elbows(run, 0.2);
    for (const amount of [0, 0.5, 1]) expect(partOf(line, amount, 50)).toHaveLength(50);
    expect(partOf(line, 1, 50).at(-1)![0]).toBeCloseTo(2);
    expect(lengths(partOf(line, 0.5, 200)).at(-1)).toBeCloseTo(lengths(line).at(-1)! / 2, 2);
  });
  it("refuses a pipe of one point", () => {
    expect(() => elbows([[0, 0, 0]], 0.2)).toThrow("two points");
  });
});
