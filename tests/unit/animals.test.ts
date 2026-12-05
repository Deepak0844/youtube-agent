import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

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
    expect(Object.keys(c.animals).sort()).toEqual(["cow", "dog"]);
    expect(c.animalMoves).toEqual(["stand", "walk"]);
    expect(c.animalMoods).toEqual(["calm"]);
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
      expect(a.headSize, name).toBeGreaterThan(0);
      expect(a.rest, name).toBe(name === "dog" ? "sit" : "lie");
    }
  });
});
