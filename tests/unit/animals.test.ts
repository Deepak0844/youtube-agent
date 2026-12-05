import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as rules from "../../engine-kit/mango-world/kit/animal-rules.js";
import { hasPython, twoKits } from "./two-kits";

// The cartoon world's animals (Part 2d): model files checked from their GLB header, without Blender.

const DIR = "engine-kit/cartoon-world";
interface Animal { file: string; size: number[]; coats: Record<string, string[]>; stride: { walk: number; run?: number }; runFrom: number; rest: string; headSize: number }
interface Glb {
  nodes?: { name?: string }[];
  skins?: { joints: number[] }[];
  animations?: { name?: string }[];
  meshes?: { primitives: { indices?: number; attributes: { POSITION: number } }[] }[];
  accessors?: { count: number }[];
}
const catalog = () => JSON.parse(readFileSync(`${DIR}/catalog.json`, "utf8")) as { animals: Record<string, Animal>; animalMoves: string[]; animalMoods: string[] };
function glb(file: string): Glb {
  const b = readFileSync(`${DIR}/models/${file}`);
  return JSON.parse(b.toString("utf8", 20, 20 + b.readUInt32LE(12))) as Glb;
}
const BONES = ["root", "body", "neck", "head", "jaw", "ear.L", "ear.R", "eye.L", "eye.R", "tail.1", "tail.2", "tail.3", ...["front", "back"].flatMap((e) => ["upper", "lower", "foot"].flatMap((p) => ["L", "R"].map((s) => `${e}_${p}.${s}`)))].sort();

describe("the cartoon world's animals", () => {
  it("lists the animals, their movements and moods", () => {
    const c = catalog();
    expect(Object.keys(c.animals).sort()).toEqual(["buffalo", "cow", "dog", "goat"]);
    expect(c.animalMoves).toEqual(["stand", "walk", "run", "eat", "rest"]);
    expect(c.animalMoods).toEqual(["calm", "happy", "alarmed"]);
  });
  it("gives every animal the same bones, and every movement and mood", () => {
    const c = catalog();
    const want = [...c.animalMoves, ...c.animalMoods.map((m) => `mood-${m}`)].sort();
    for (const [name, a] of Object.entries(c.animals)) {
      const g = glb(a.file);
      expect((g.skins?.[0]?.joints ?? []).map((i) => g.nodes![i]!.name).sort(), name).toEqual(BONES);
      expect((g.animations ?? []).map((x) => x.name).sort(), name).toEqual(want);
    }
  });
  it("keeps each animal small, with its coats, stride and way of resting", () => {
    for (const [name, a] of Object.entries(catalog().animals)) {
      const g = glb(a.file);
      const tris = (g.meshes ?? []).flatMap((m) => m.primitives).reduce((n, p) => n + g.accessors![p.indices!]!.count / 3, 0);
      expect(tris, name).toBeLessThanOrEqual(25000);
      expect(Object.keys(a.coats).length, name).toBeGreaterThanOrEqual(2);
      expect(Object.keys(a.coats).length, name).toBeLessThanOrEqual(3);
      for (const c of Object.values(a.coats)) for (const hex of c) expect(hex).toMatch(/^[0-9A-F]{6}$/);
      expect(a.stride.walk, name).toBeGreaterThan(0);
      expect(a.stride.run, name).toBeGreaterThan(a.stride.walk);
      expect(a.headSize, name).toBeGreaterThan(0);
      expect(a.rest, name).toBe(name === "dog" ? "sit" : "lie");
    }
  });
});

describe.skipIf(!hasPython)("animal rules, the same in both kits", () => {
  const { both, bothThrow } = twoKits("animal_rules", rules);
  const WHERE = "Animals go in street, village, beach or city; only the dog goes in home.";
  it("works out the frame like a person's", () => {
    both("animal_frame", [24, true, null, 3.0, 1.2], 12); // 2.5 rounds of a 24-frame walk
    both("animal_frame", [24, false, 5.0, null, null], 24); // a non-looping move holds its last frame
    both("animal_frame", [24, true, -1, null, null], 0);
  });
  it("keeps walking through the corners of a path, and fades in and out only where it starts and stops", () => {
    const line = [[0, [0, 0, 0]], [2, [1, 0, 0]], [4, [2, 0, 0]]];
    both("animal_going", [line, 2], 1);
    both("animal_going", [line, 4], 0.104);
    both("animal_going", [line, 4.3], 0);
    both("animal_going", [line, -1], 0);
    const halt = [[0, [0, 0, 0]], [2, [1, 0, 0]], [3, [1, 0, 0]], [5, [2, 0, 0]]];
    both("animal_going", [halt, 2.5], 0);
    both("animal_going", [halt, 4], 1);
  });
  it("walks or runs by speed", () => {
    both("gait", [1.0, 1.6], "walk");
    both("gait", [2.0, 1.6], "run");
    // a big animal's legs go by metres / scale, so the switch does too: a cow twice the size walks at its own walk pace
    both("gait", [1.52, 0.9, 2], "walk");
    both("gait", [2.0, 0.9, 2], "run");
  });
  it("takes moves in the order given when two start together", () => {
    both("animal_moves", [[[0, "walk"], [0, "eat"]]], [[0, "walk"], [0, "eat"]]);
    both("animal_moves", [[[3, "rest"], [0, "stand"]]], [[0, "stand"], [3, "rest"]]);
    both("animal_moves", [null], [[0, "stand"]]);
  });
  it("refuses a path or a look it cannot follow, with words for the film", () => {
    bothThrow("animal_check", [[], null], "An animal's path needs at least one [seconds, [x, y, z]].");
    bothThrow("animal_check", [null, [1, 2]], "An animal's look is a point [x, y, z].");
    both("animal_check", [[[0, [0, 0, 0]]], [1, 2, 3]], null);
    both("animal_check", [null, null], null);
  });
  it("blinks, but never when alarmed", () => {
    both("animal_eye", [0.05, 0, "calm"], 0.08);
    both("animal_eye", [0.05, 0, "alarmed"], 1.15);
    both("animal_eye", [1.0, 0, "calm"], 1);
  });
  it("turns its head towards a point, within limits", () => {
    both("animal_look", [[0, -5, 1.2], [0, 0, 0], 0, 1, 1.2], [0, 0]);
    both("animal_look", [[5, 0, 1.2], [0, 0, 0], 0, 1, 1.2], [70, 0]);
    both("animal_look", [[0, -1, 9], [0, 0, 0], 0, 1, 1.2], [0, 35]);
  });
  it("keeps animals to the places they belong", () => {
    both("animal_place", ["dog", "home"], null);
    both("animal_place", ["cow", "village"], null);
    bothThrow("animal_place", ["cow", "home"], `"cow" cannot be in home. ${WHERE}`);
    bothThrow("animal_place", ["dog", "underwater"], `"dog" cannot be in underwater. ${WHERE}`);
  });
});

describe("animals in both kits", () => {
  const py = readFileSync("engine-kit/blender/kit/kit.py", "utf8");
  const js = readFileSync("engine-kit/mango-world/kit/kit.js", "utf8");
  const WHERE = "Animals go in street, village, beach or city; only the dog goes in home.";
  it("ships the animal files into the box", () => {
    const box = readFileSync("helper/blender/box.ts", "utf8");
    expect(box).toContain('"animal.py", "animal_rules.py"');
  });
  it("places an animal only after a place, and only where animals go", () => {
    expect(py).toContain("def animal(self");
    for (const kit of [py, js]) expect(kit).toContain("kit.animal needs a kit.place(...) before it.");
    expect(readFileSync("engine-kit/blender/kit/animal_rules.py", "utf8")).toContain(WHERE);
    expect(readFileSync("engine-kit/mango-world/kit/animal-rules.js", "utf8")).toContain(WHERE);
  });
  it("keeps word captions off animals' heads", () => {
    expect(py.slice(py.indexOf("def _face_at"))).toMatch(/self\._animals/);
    expect(js.slice(js.indexOf("  heads() {"))).toMatch(/this\.animals/);
  });
  it("names every animal, animal move and animal mood in both guides", () => {
    const c = JSON.parse(readFileSync(`${DIR}/catalog.json`, "utf8")) as { animals: Record<string, unknown>; animalMoves: string[]; animalMoods: string[] };
    for (const f of ["engine-kit/blender/guides/TECHNIQUE.md", "engine-kit/mango-world/guides/TECHNIQUE.md"]) {
      const guide = readFileSync(f, "utf8");
      expect(guide, f).toContain("### Animals");
      for (const n of [...Object.keys(c.animals), ...c.animalMoves, ...c.animalMoods]) expect(guide, `${f} ${n}`).toMatch(new RegExp(`(?<![a-z-])${n}(?![a-z-])`));
    }
  });
});
