// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

// The kit needs a browser; the maths does not. Stand in for real.js so action.js loads in Node.
vi.mock("../../engine-kit/anything-3d/kit/real.js", () => ({ THREE: {}, mat: {}, shapes: {}, add: () => {} }));
// @ts-expect-error -- plain browser module from the kit, no types
import { levelX, radiusAt } from "../../engine-kit/anything-3d/kit/action.js";

describe("anything-3d action maths", () => {
  it("radiusAt interpolates the profile", () => {
    const p = [[0, -1], [1, 0], [0, 1]];
    expect(radiusAt(p, -0.5)).toBe(0.5);
    expect(radiusAt(p, 0)).toBe(1);
    expect(radiusAt(p, 2)).toBe(0);
  });
  it("levelX keeps the surface level", () => {
    const tilt = 0.2, level = -0.32;
    const height = (y: number) => levelX(y, tilt, level) * Math.sin(tilt) + y * Math.cos(tilt);
    expect(Math.abs(height(-1) - height(1))).toBeLessThan(1e-9);
    expect(height(0)).toBeCloseTo(level, 9);
  });
});
