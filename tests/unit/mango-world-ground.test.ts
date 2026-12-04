import { describe, expect, it } from "vitest";
import { faceQuads, groundLayers, needGround, random, tubeRings } from "../../engine-kit/mango-world/kit/maths.js";

// The cut-open ground of the browser world, ported from World.ground in engine-kit/blender/kit/world.py.

type Hole = [number, number, number, number];
const layers: [string, number][] = [["soil", 0.9], ["sand", 1.9], ["rock", 2], ["wetrock", 3.2]];
const holes: Hole[] = [[-1, -0.4, -6.6, 0], [0.9, 2.9, -2.7, -1.3]];
const half = 17;

/** [lowest, highest] of every quad of every layer that stands over x. */
const over = (faces: ReturnType<typeof faceQuads>, x: number) =>
  faces.flatMap((layer) =>
    layer.quads
      .filter(([a, b]) => a![0]! <= x && (x < b![0]! || b![0] === x && x === half))
      .map(([a, b, c, d]) => {
        const k = (x - a![0]!) / (b![0]! - a![0]!);
        return [a![1]! + (b![1]! - a![1]!) * k, d![1]! + (c![1]! - d![1]!) * k] as [number, number];
      }),
  );

describe("the cut face", () => {
  const faces = faceQuads(layers, holes, half);
  it("leaves nothing inside a hole", () => {
    for (const layer of faces)
      for (const [a, b, c, d] of layer.quads) {
        const x = (a![0]! + b![0]!) / 2;
        for (const [x0, x1, z0, z1] of holes) {
          if (x < x0 || x > x1) continue;
          const low = (a![1]! + b![1]!) / 2;
          const high = (c![1]! + d![1]!) / 2;
          expect(Math.min(high, z1) - Math.max(low, z0)).toBeLessThanOrEqual(1e-3);
        }
      }
  });
  it("covers from the surface down with no gap, at both ends and the middle", () => {
    for (const x of [-half, 0, half]) {
      const spans = over(faces, x).sort((a, b) => b[1] - a[1]);
      expect(spans[0]![1]).toBeCloseTo(0);
      for (let i = 1; i < spans.length; i++) expect(spans[i]![1]).toBeCloseTo(spans[i - 1]![0]);
      expect(spans.at(-1)![0]).toBeLessThan(-30);
    }
  });
});

describe("the ground's rules", () => {
  const spec = { layers: [["soil", 1], ["sand", 1.9], ["rock", 2], ["wetrock", 1]] as [string, number][], stones: { soil: [], sand: [], rock: [], wetrock: [] } };
  it("fills the last default layer down to the cut", () => {
    expect(groundLayers(spec, 8).at(-1)![1]).toBeCloseTo(3.1);
    expect(groundLayers(spec, 2).at(-1)![1]).toBe(1);
  });
  it("names the ground kinds for a wrong one", () => {
    expect(() => groundLayers(spec, 8, [["lava", 1]])).toThrow('There is no ground layer "lava". Ground layers: soil, sand, rock, wetrock.');
  });
  it("needs a place with open ground", () => {
    expect(() => needGround(null)).toThrow("kit.ground needs a kit.place(..., { cut: metres }) before it.");
    expect(() => needGround({ cut: 0 })).toThrow("kit.ground needs");
  });
});

describe("chance in the ground", () => {
  it("is the same every time for the same seed, and not for another", () => {
    const take = (seed: string) => {
      const r = random(seed);
      return [r.uniform(0, 1), r.uniform(0, 1)];
    };
    expect(take("1.00 -7.60")).toEqual(take("1.00 -7.60"));
    expect(take("1.00 -7.60")).not.toEqual(take("-3.20 -7.60"));
  });
  it("makes a tube thicker in places", () => {
    const rings = tubeRings([[0, 0, 0], [0, 0, 1], [0, 0, 2]], [0.1, 0.2, 0.05], 6);
    expect(rings.map((ring) => Math.hypot(ring[0]!.point[0]!, ring[0]!.point[1]!).toFixed(2))).toEqual(["0.10", "0.20", "0.05"]);
  });
});
