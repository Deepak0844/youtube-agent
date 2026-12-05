import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The ready cut-open pieces of the cartoon world, read from the catalogue and the model files without Blender.

const DIR = "engine-kit/cartoon-world";
type Point = [number, number, number];
interface Piece { file: string; what: string; kit: string; guide: string; rooms: [number, number, number, number][]; parts: Record<string, Point>; paths: Record<string, Point[]>; values: Record<string, number | number[]> }
interface Glb { nodes?: { name?: string }[]; accessors?: { count: number }[]; meshes?: { primitives: { indices?: number }[] }[] }

const catalog = () => JSON.parse(readFileSync(`${DIR}/catalog.json`, "utf8")) as { pieces: Record<string, Piece> };
function glb(file: string): Glb {
  const b = readFileSync(`${DIR}/models/${file}`);
  return JSON.parse(b.toString("utf8", 20, 20 + b.readUInt32LE(12))) as Glb;
}
const names = (g: Glb) => (g.nodes ?? []).map((n) => n.name ?? "");
const triangles = (g: Glb) => (g.meshes ?? []).flatMap((m) => m.primitives).reduce((a, p) => a + (p.indices === undefined ? 0 : g.accessors![p.indices]!.count / 3), 0);

const WATER = "sump pump rising-pipe tank float down-pipe tap sink drain-bend drain-pipe".split(" ");
describe("the ready cut-open pieces", () => {
  it("has home water with every part and path", () => {
    const p = catalog().pieces["water-home"]!;
    expect(Object.keys(p.parts).sort()).toEqual([...WATER].sort());
    expect(Object.keys(p.paths).sort()).toEqual(["down", "drain", "rising", "tap"]);
    expect(p.guide).toBe("water-home");
    // every buried point of a part or path lies in a room
    const buried = [...Object.values(p.parts), ...Object.values(p.paths).flat()].filter(([, , z]) => z < 0);
    for (const [x, , z] of buried) expect(p.rooms.some(([x0, x1, z0, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1), `${x},${z}`).toBe(true);
  });
  it("has the computer, desktop and server, with the same parts and paths", () => {
    const parts = "case board processor cooler memory storage power-supply fan network-port".split(" ").sort();
    for (const form of ["desktop", "server"]) {
      const p = catalog().pieces[form]!;
      expect(Object.keys(p.parts).sort(), form).toEqual(parts);
      expect(Object.keys(p.paths).sort(), form).toEqual(["memory-processor", "network-board", "processor-network", "storage-memory"]);
      expect([p.kit, p.guide], form).toEqual(["computer", "computer"]);
    }
  });
  it("has the engines, one and four cylinders", () => {
    const one = "cylinder piston connecting-rod crank intake-valve exhaust-valve spark-plug intake-pipe exhaust-pipe".split(" ");
    expect(Object.keys(catalog().pieces["engine-1"]!.parts).sort()).toEqual([...one].sort());
    const each = ["cylinder", "piston", "connecting-rod", "intake-valve", "exhaust-valve", "spark-plug"];
    const four = ["crank", "intake-pipe", "exhaust-pipe", ...each.flatMap((p) => [1, 2, 3, 4].map((k) => `${p}-${k}`))];
    expect(Object.keys(catalog().pieces["engine-4"]!.parts).sort()).toEqual(four.sort());
    for (const n of ["engine-1", "engine-4"]) expect([catalog().pieces[n]!.kit, catalog().pieces[n]!.guide]).toEqual(["engine", "engine"]);
  });
  it("has a node in the model for every part", () => {
    for (const [name, p] of Object.entries(catalog().pieces)) {
      const nodes = names(glb(p.file));
      for (const part of Object.keys(p.parts)) expect(nodes.some((n) => n.startsWith(`${part}_`)), `${name} ${part}`).toBe(true);
    }
  });
  it("stays within the triangle limit", () => {
    for (const p of Object.values(catalog().pieces)) expect(triangles(glb(p.file))).toBeLessThanOrEqual(40_000);
  });
});
