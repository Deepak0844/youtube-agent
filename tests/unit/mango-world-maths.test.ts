import { describe, expect, it } from "vitest";
import { actingAt, along, eyeHigh, facing, going, isUpper, lookAngles, pick, travel } from "../../engine-kit/mango-world/kit/maths.js";

// The browser kit's movement rules, ported from engine-kit/blender/kit/cast.py and kit.py.

type Path = [number, [number, number, number]][];
const walk: Path = [[0, [0, 0, 0]], [2, [4, 0, 0]]];

describe("mango world maths", () => {
  it("goes along a path: place, metres, speed and heading", () => {
    const [place, metres, speed, heading] = along(walk, 1);
    expect(place[0]).toBeCloseTo(2);
    expect(metres).toBeCloseTo(2);
    expect(speed).toBeCloseTo(2);
    expect(heading).toBeCloseTo(90);
  });
  it("holds the ends of a path", () => {
    expect(along(walk, -1)).toEqual([[0, 0, 0], 0, 0, null]);
    expect(along(walk, 9)).toEqual([[4, 0, 0], 4, 0, null]);
  });
  it("keeps the heading of something that stands", () => {
    const path: Path = [...walk, [5, [4, 0, 0]]];
    expect(travel(path, 3)[2]).toBeCloseTo(90);
    expect(travel(path, -1)[2]).toBeCloseTo(90);
  });
  it("names the right names for a wrong one", () => {
    expect(() => pick("light", "dawn", ["sunny", "rain"])).toThrow('There is no light "dawn". Lights: sunny, rain.');
  });
  it("holds the first move before it starts and blends into the next", () => {
    const moves: [number, string][] = [[1, "stand"], [3, "wave"]];
    expect(actingAt(moves, 0)).toEqual([{ move: "stand", seconds: -1, weight: 1 }]);
    const half = actingAt(moves, 3.125);
    expect(half.map((m) => m.move)).toEqual(["stand", "wave"]);
    expect(half[1]!.weight).toBeCloseTo(0.5);
    expect(actingAt(moves, 99)).toHaveLength(1);
  });
  it("is on its way only around a stretch", () => {
    const path: Path = [[1, [0, 0, 0]], [3, [4, 0, 0]]];
    expect(going(path, 0)).toBe(0);
    expect(going(path, 2)).toBe(1);
    expect(going(path, 5)).toBe(0);
  });
  it("turns the short way", () => {
    // heading 170 asked from a rest of -170: half way through the turn it is at 180 (or -180), never near 0
    const d = (170 * Math.PI) / 180;
    const path: Path = [[0, [0, 0, 0]], [10, [Math.sin(d), -Math.cos(d), 0]]];
    expect(Math.abs(facing(path, 0.125, -170))).toBeCloseTo(180);
  });
  it("blinks, widens and narrows the eyes", () => {
    expect(eyeHigh(0.05, 0, "happy")).toBe(0.08);
    expect(eyeHigh(1, 0, "happy")).toBe(1);
    expect(eyeHigh(0.05, 0, "shocked")).toBe(1.13);
    expect(eyeHigh(1, 0, "tired")).toBe(0.78);
  });
  it("matches arm bones with or without their dots", () => {
    for (const b of ["upperarm.L", "upperarmL", "handR", "head", "spine"]) expect(isUpper(b), b).toBe(true);
    for (const b of ["thigh.L", "shinR", "hips", "footL"]) expect(isUpper(b), b).toBe(false);
  });
  it("limits how far a head turns", () => {
    expect(lookAngles([0, -5, 1.45], [0, 0, 0], 0, 1)).toEqual({ side: 0, up: 0 });
    expect(lookAngles([5, 0, 1.45], [0, 0, 0], 0, 1).side).toBeCloseTo(85);
    expect(lookAngles([0, -1, 9], [0, 0, 0], 0, 1).up).toBeCloseTo(40);
  });
});
