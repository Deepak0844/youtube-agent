import { describe, expect, it } from "vitest";
import { Parts, checkBorewell, needDugWell, wellWater } from "../../engine-kit/mango-world/kit/maths.js";

// The borewell's rules, from engine-kit/blender/kit/borewell.py. How it looks is checked by drawing it.

const place = { cut: 8, size: 1, around: [0, 0, 0] as [number, number, number] };
const layers: [string, number][] = [["soil", 0.9], ["clay", 1.3], ["rock", 5]];
const ask = { x: -0.7, deep: 6, width: 0.6, layers };

describe("kit.borewell's limits", () => {
  it("takes a good one", () => {
    expect(() => checkBorewell(place, ask)).not.toThrow();
    expect(() => checkBorewell(place, { ...ask, well: [1.6, 2.5] })).not.toThrow();
  });
  it("needs open ground", () => {
    expect(() => checkBorewell(null, ask)).toThrow("kit.borewell needs a kit.place(..., { cut: metres }) before it.");
    expect(() => checkBorewell({ ...place, cut: 0 }, ask)).toThrow("kit.borewell needs");
  });
  it("names the limits of depth and width", () => {
    expect(() => checkBorewell(place, { ...ask, deep: 7.9 })).toThrow("kit.borewell: deep must be from 1 to 7.8 here (the cut shows 8 m).");
    expect(() => checkBorewell(place, { ...ask, width: 1 })).toThrow("kit.borewell: width must be from 0.4 to 0.9.");
    expect(() => checkBorewell({ ...place, size: 2 }, ask)).toThrow("kit.borewell works in a place with the default around and size.");
  });
  it("needs layers as thick as the hole is deep", () => {
    expect(() => checkBorewell(place, { ...ask, layers: [["soil", 1]] })).toThrow("kit.borewell: the layers together must be at least as thick as deep.");
  });
  it("names the limits of a dug well", () => {
    const wrong = "kit.borewell: well is [wide, deep]: wide from 0.9 to 2.4, deep from 0.3 to 3.5.";
    expect(() => checkBorewell(place, { ...ask, well: [0.7, 2] })).toThrow(wrong);
    expect(() => checkBorewell(place, { ...ask, well: [1.6, 3.9] })).toThrow(wrong);
    expect(() => needDugWell(0)).toThrow("hole.well needs kit.borewell({ well: [wide, deep] }).");
  });
});

describe("what a borewell shows", () => {
  it("hides a part that this update did not ask for", () => {
    const shown: Record<string, boolean> = { pump: true, bucket: true };
    const parts = new Parts();
    const settle = () => parts.settle(["pump", "bucket"], (key) => (shown[key] = false));
    parts.use("pump");
    parts.use("bucket");
    settle(); // t = 1
    expect(shown).toEqual({ pump: true, bucket: true });
    parts.use("bucket");
    settle(); // t = 2
    expect(shown).toEqual({ pump: false, bucket: true });
  });
  it("puts water in the dug well, and in the narrow hole under it only below the well", () => {
    // 6 m drilled under a 2.5 m well, water standing 1 m down
    expect(wellWater({ depth: 6, water: 1, dug: 2.5, wellLevel: 1 })).toEqual([
      { top: 1, bottom: 2.5, surface: 1 },
      { top: 2.5, bottom: 6, surface: null },
    ]);
  });
  it("has no water below what was dug or drilled", () => {
    expect(wellWater({ depth: 3, water: 4, dug: 0, wellLevel: null })).toEqual([null, null]);
    expect(wellWater({ depth: 3, water: 1.2, dug: 0, wellLevel: null })).toEqual([null, { top: 1.2, bottom: 3, surface: 1.2 }]);
  });
});
