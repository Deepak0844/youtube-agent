import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PROMPTS } from "@/server/mango/prompts";
import { seedsFor } from "@/server/mango/seeds";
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
      underwater: ["shallow", "deep"],
      space: ["space"],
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
    for (const f of ["place_rules.py", "place_datacentre.py", "place_underwater.py", "place_space.py"]) expect(box).toContain(`"${f}"`);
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
    bothThrow("lamp_on", [1, 0, 2], "busy must be a number from 0 to 1.");
  });
});

describe.skipIf(!hasPython)("underwater, the same in both looks", () => {
  it("lays the seabed, the cable and the light rays alike", () => {
    for (const [x, y] of [[0, 0], [-3.3, 1.2], [5, 9], [12, 30]]) both("seabed_height", [x, y], rules.seabedHeight(x!, y!));
    both("cable_points", [], rules.cablePoints());
    both("ray_quads", [], rules.rayQuads());
    expect(rules.cablePoints()).toHaveLength(49);
    expect(rules.seabedHeight(0, 1)).toBeLessThan(0.1); // the open water near the camera stays low
  });
  it("moves the fish, the bubbles and the signal alike", () => {
    expect([rules.signalAt(0, 20), rules.signalAt(25, 20), rules.signalAt(-5, 20)]).toEqual([0, 0.25, 0.75]);
    both("signal_at", [25, 20], 0.25);
    both("signal_at", [-5, 20], 0.75);
    both("fish_at", [3.2, 4], rules.fishAt(3.2, 4));
    for (const t of [0, 1.7, 9.25]) for (const i of [0, 5, 11]) both("fish_at", [t, i], rules.fishAt(t, i));
    for (const t of [0, 2.3, 7.9]) for (const i of [0, 7, 17]) both("bubble_at", [t, i], rules.bubbleAt(t, i));
    for (const d of [0, 13.5, -4, 100]) both("pulse_at", [d], rules.pulseAt(d));
  });
  it("lets only the deep sea carry a signal", () => {
    both("check_set", ["underwater", "deep", "signal", 12], 12);
    both("check_set", ["underwater", "deep", "signal", null], null);
    both("check_set", ["underwater", "shallow", "fish", 0.5], 0.5);
    bothThrow("check_set", ["underwater", "shallow", "signal", 3], 'only "deep" has a cable: leave out signal.');
    bothThrow("check_set", ["underwater", "deep", "signal", "far"], "signal is metres along the cable: a number.");
    bothThrow("check_set", ["underwater", "deep", "fish", 2], "fish must be a number from 0 to 1.");
    // not a number: the same film error in both, never a Python TypeError or a quiet 0 from null
    for (const bad of [null, "1", true]) bothThrow("check_set", ["underwater", "deep", "fish", bad], "fish must be a number from 0 to 1.");
    // how many show: a half rounds up in both (Python's round() went to the even number: 4 bubbles against 5)
    both("shown_count", [0.25, 18], 5);
    both("shown_count", [0.375, 12], 5);
    both("shown_count", [0.5, 1], 1);
    both("shown_count", [0, 12], 0);
  });
});

describe.skipIf(!hasPython)("the Earth from space, the same in both looks", () => {
  // a point turned by a quaternion [w, x, y, z]
  const turn = ([w, x, y, z]: number[], [px, py, pz]: number[]) => {
    const tx = 2 * (y! * pz! - z! * py!);
    const ty = 2 * (z! * px! - x! * pz!);
    const tz = 2 * (x! * py! - y! * px!);
    return [px! + w! * tx + (y! * tz - z! * ty), py! + w! * ty + (z! * tx - x! * tz), pz! + w! * tz + (x! * ty - y! * tx)];
  };
  it("puts latitude and longitude on the globe, 0/0 facing the camera", () => {
    both("globe_point", [0, 0], [0, -1, 0]);
    both("globe_point", [90, 0], [0, 0, 1]);
    both("globe_point", [0, 90], [1, 0, 0]); // east is to the right
    both("city", ["Chennai"], [13.08, 80.27]);
    both("city", [[51.5, -0.1]], [51.5, -0.1]);
    bothThrow("globe_point", [91, 0], "latitude must be from -90 to 90.");
    bothThrow("city", ["Pune"], '"Pune" is not a city here. Cities: Chennai, Mumbai, Delhi, Singapore, Dubai, London, New York, Tokyo, Sydney. Or give [latitude, longitude].');
  });
  it("turns the globe so the city it faces is in front", () => {
    for (const c of ["Chennai", "London", "New York", "Sydney"]) {
      both("globe_turn", [c, 0], rules.globeTurn(c, 0));
      const [lat, lon] = rules.city(c);
      const p = turn(rules.globeTurn(c, 0), rules.globePoint(lat!, lon!));
      expect(p.map((v) => Math.round(v * 1e5) / 1e5 + 0)).toEqual([0, -1, 0]);
    }
    both("globe_turn", [[20, 40], 0.25], rules.globeTurn([20, 40], 0.25));
  });
  it("draws a route over the surface, raised in the middle", () => {
    const r = (v: number[]) => v.map((x) => Math.round(x * 1e5) / 1e5 + 0);
    const a = rules.arc("Chennai", "London", 24);
    expect(a).toHaveLength(24);
    expect(r(a[0]!)).toEqual(r(rules.globePoint(13.08, 80.27)));
    expect(r(a.at(-1)!)).toEqual(r(rules.globePoint(51.51, -0.13)));
    expect(Math.hypot(...a[12]!)).toBeGreaterThan(1);
    both("arc", ["Chennai", "London", 24], a);
    bothThrow("arc", ["Chennai", "Chennai", 8], "a route needs two different points that are not exactly opposite.");
    bothThrow("arc", [[10, 20], [-10, -160], 8], "a route needs two different points that are not exactly opposite.");
  });
  it("says where a city is now, or nothing on the far side", () => {
    expect(rules.globeSpot("Chennai", "Chennai", 0)!.map((v) => Math.round(v * 1e5) / 1e5 + 0)).toEqual([0, -1, 0]);
    expect(rules.globeSpot("New York", "Chennai", 0)).toBeNull();
    both("globe_spot", ["London", "Chennai", 0], rules.globeSpot("London", "Chennai", 0));
    both("globe_spot", ["Sydney", "Chennai", 0.1], rules.globeSpot("Sydney", "Chennai", 0.1));
  });
  it("moves the satellites and lays the clouds alike", () => {
    for (const t of [0, 3.3, 11]) for (const i of [0, 1, 2]) both("satellite_at", [t, i], rules.satelliteAt(t, i));
    both("cloud_spots", [], rules.cloudSpots());
  });
  it("checks what a film sets in space", () => {
    const routes = Array.from({ length: 7 }, () => ["Chennai", "London", 1]);
    bothThrow("check_set", ["space", "space", "routes", routes], "at most 6 routes.");
    bothThrow("check_set", ["space", "space", "face", [100, 0]], "latitude must be from -90 to 90."); // at set, not later while drawing
    bothThrow("check_set", ["space", "space", "routes", [["Chennai", "Chennai", 1]]], "a route needs two different points that are not exactly opposite.");
    bothThrow("check_set", ["space", "space", "routes", [["Chennai", "London", 2]]], "a route's amount must be from 0 to 1.");
    both("check_set", ["space", "space", "routes", [["Chennai", "London", 0.5]]], [["Chennai", "London", 0.5]]);
    both("check_set", ["space", "space", "signal", 1.5], 1.5);
    bothThrow("check_set", ["space", "space", "satellites", 4], "satellites must be from 0 to 3.");
    bothThrow("check_set", ["space", "space", "clouds", 1], "clouds is true or false.");
    bothThrow("check_set", ["space", "space", "face", "Pune"], '"Pune" is not a city here. Cities: Chennai, Mumbai, Delhi, Singapore, Dubai, London, New York, Tokyo, Sydney. Or give [latitude, longitude].');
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

describe("what the film's AI is told about the places", () => {
  it("gives a 3D drawing run each place's own guide", async () => {
    const scratch = mkdtempSync(path.join(tmpdir(), "places-"));
    for (const style of ["blender-3d", "cartoon-world"] as const) {
      const seeds = await seedsFor("film", path.join(scratch, style), style);
      const guides = seeds.refDirs!.find((r) => r.to === "guides")!.from;
      expect(existsSync(path.join(guides, "places", "datacentre.md")), style).toBe(true);
    }
    rmSync(scratch, { recursive: true, force: true });
  });
  it("names each place with its own lights in a 3D treatment", () => {
    const t = PROMPTS.treatment("blender-3d");
    expect(t).toContain("datacentre (bright, dim)");
    expect(t).toContain("street (sunny, rain, evening, night)");
    expect(PROMPTS.treatment("whiteboard")).not.toContain("datacentre");
  });
  it("points both technique guides at the place guide", () => {
    for (const kit of ["blender", "mango-world"]) expect(readFileSync(`engine-kit/${kit}/guides/TECHNIQUE.md`, "utf8")).toContain("ref/guides/places/datacentre.md");
  });
  it("tells the browser only methods the browser kit has, and no Blender", () => {
    const browserKit = readFileSync("engine-kit/mango-world/kit/kit.js", "utf8");
    const guide = readFileSync("engine-kit/mango-world/guides/places/datacentre.md", "utf8");
    expect(guide).not.toMatch(/bpy|kit\.[a-z]+_[a-z]/);
    for (const [, m] of guide.matchAll(/kit\.([a-zA-Z]+)\(/g)) expect(browserKit, m).toMatch(new RegExp(`^ {2}(async )?${m}\\(`, "m"));
  });
});

describe("two places in one film", () => {
  const py = readFileSync("engine-kit/blender/kit/kit.py", "utf8");
  const js = readFileSync("engine-kit/mango-world/kit/kit.js", "utf8");
  it("lets a film choose the place shown, in both looks", () => {
    expect(py).toMatch(/^ {4}def go\(self, place\):/m);
    expect(js).toMatch(/^ {2}go\(place\) \{/m);
    for (const kit of [py, js]) {
      expect(kit).toContain("A film has at most two places.");
      expect(kit).toContain("kit.go takes a place that kit.place returned.");
    }
    expect(readFileSync("engine-kit/blender/kit/run.py", "utf8")).toMatch(/film\.build\(kit\)\n\s+kit\.after_build\(\)/);
  });
  it("switches only when there are two places", () => {
    expect(py).toMatch(/def after_build\(self\):\n(\s+""".*"""\n)?\s+if len\(self\._places\) < 2:\n\s+return/);
    expect(js).toMatch(/if \(this\.groups\) \{/);
  });
  it.skipIf(!hasPython)("shows the first place unless told otherwise", () => {
    both("shown_place", [null, ["home", "street"]], 0);
    both("shown_place", [1, ["home", "street"]], 1);
    bothThrow("shown_place", [2, ["home", "street"]], "kit.go takes a place that kit.place returned.");
  });
});
