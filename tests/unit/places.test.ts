import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The cartoon world's places and the lights each one has (Part 2c).

const catalog = JSON.parse(readFileSync("engine-kit/cartoon-world/catalog.json", "utf8")) as { places: string[]; lights: string[]; placeLights: Record<string, string[]> };
const world = readFileSync("engine-kit/blender/kit/world.py", "utf8");
const SURFACE = ["sunny", "rain", "evening", "night"];

describe("places and their lights", () => {
  it("gives every place its own lights, the first being the default", () => {
    expect(catalog.lights).toEqual(SURFACE);
    expect(catalog.placeLights).toEqual({
      street: SURFACE,
      home: SURFACE,
      village: SURFACE,
      beach: SURFACE,
      city: SURFACE,
      datacentre: ["bright", "dim"],
    });
    expect(Object.keys(catalog.placeLights)).toEqual(catalog.places);
  });

  it("holds the same lights in the Blender kit", () => {
    const block = /^PLACE_LIGHTS = \{$([\s\S]*?)^\}$/m.exec(world)?.[1] ?? "";
    const parsed = Object.fromEntries([...block.matchAll(/^ {4}"([a-z]+)": (\w+|\([^)]*\)),?$/gm)].map(([, name, v]) => [name, v === "SURFACE" ? SURFACE : [...v!.matchAll(/"([a-z]+)"/g)].map((m) => m[1])]));
    expect(parsed).toEqual(catalog.placeLights);
  });

  it("says which lights a place has, and which places have open ground", () => {
    expect(world).toContain('is not a light of {name}. Lights: {", ".join(names)}.');
    expect(world).toContain('has no open ground: leave out cut, or use street, village, beach or city.');
  });

  it("sends the data centre's files into the drawing box", () => {
    const box = readFileSync("helper/blender/box.ts", "utf8");
    for (const f of ["place_rules.py", "place_datacentre.py"]) expect(box).toContain(`"${f}"`);
  });
});
