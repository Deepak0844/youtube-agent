import { describe, expect, it } from "vitest";
import { sandHeight, shore, seaWave } from "../../engine-kit/mango-world/kit/maths.js";

// The beach's shape (world.shore, world.sand_height). The numbers below are printed by the Python.

describe("the beach", () => {
  it("has the Blender kit's coast", () => {
    expect(shore(0)).toBeCloseTo(1.8, 6);
    expect(shore(-5)).toBeCloseTo(1.8, 6);
    expect(shore(10)).toBeCloseTo(1.003786, 6);
  });
  it("has the Blender kit's sand", () => {
    const here = (y: number) => [-12, -6, 1.8, 6].map((x) => sandHeight(x, y));
    [0.36125, 0.005, -0.817686, -2.482265].forEach((z, i) => expect(here(0)[i]).toBeCloseTo(z, 5));
    [0.281605, 0, -1.219373, -2.639713].forEach((z, i) => expect(here(10)[i]).toBeCloseTo(z, 5));
  });
  it("keeps the water under the dry sand and moves it where it is deep", () => {
    for (const t of [0, 0.7, 1.9, 3.1]) {
      const dry = seaWave(-10, 0, t);
      expect(dry.z).toBeLessThan(dry.sand);
      expect(dry.foam).toBe(0);
    }
    const deep = [0, 0.5, 1, 1.5, 2].map((t) => seaWave(8, 0, t).z);
    expect(Math.max(...deep) - Math.min(...deep)).toBeGreaterThan(0.1);
  });
});
