import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkPlace } from "../../engine-kit/mango-world/kit/maths.js";
import * as rules from "../../engine-kit/mango-world/kit/place-rules.js";
import { hasPython, twoKits } from "./two-kits";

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

const { both, bothThrow } = twoKits("place_rules", rules as unknown as Record<string, unknown>);

describe.skipIf(!hasPython)("the places' rules, the same in both looks", () => {
  it("lights the data centre's lamps by how busy it is", () => {
    for (const t of [0, 0.5, 7]) {
      for (const i of [0, 5, 77]) {
        both("lamp_on", [t, i, 0], false);
        both("lamp_on", [t, i, 1], true);
      }
    }
    for (const t of [0.3, 1.7, 9.25]) for (const i of [3, 40, 101]) both("lamp_on", [t, i, 0.5], rules.lampOn(t, i, 0.5));
    bothThrow("lamp_on", [1, 0, 2], "busy must be from 0 to 1.");
  });
});

describe("the browser's places", () => {
  it("has no open ground in the data centre", () => {
    expect(() => checkPlace("datacentre", 1, 3)).toThrow('"datacentre" has no open ground: leave out cut, or use street, village, beach or city.');
    expect(() => checkPlace("street", 1, 3)).not.toThrow();
  });
  it("picks a place's own lights, the first when none is named", () => {
    const kit = readFileSync("engine-kit/mango-world/kit/kit.js", "utf8");
    expect(kit).toContain("placeLights[name]");
    expect(kit).toContain("is not a light of ${name}. Lights: ${names.join(\", \")}.");
  });
});
