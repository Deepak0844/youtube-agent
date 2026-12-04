import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// What the exporter wrote for the browser (npx tsx scripts/mango-world.ts export street). CI has no Blender.

const dir = "engine-kit/mango-world/places";
const catalog = JSON.parse(readFileSync("engine-kit/cartoon-world/catalog.json", "utf8")) as { objects: Record<string, unknown>; lights: string[] };

/** The JSON part of a .glb file. */
function glb(file: string) {
  const b = readFileSync(file);
  expect(b.subarray(0, 4).toString()).toBe("glTF");
  return { bytes: b.length, json: JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()) as { nodes: { name: string }[] } };
}

describe("the exported street", () => {
  const info = JSON.parse(readFileSync(`${dir}/street.json`, "utf8")) as { puts: { name: string }[]; lamps: number[][]; drops: number[][]; rings: number[][]; lights: Record<string, { toSun: number[] }> };
  it("puts only things the library has", () => {
    expect(info.puts.length).toBeGreaterThan(20);
    for (const p of info.puts) expect(Object.keys(catalog.objects), p.name).toContain(p.name);
  });
  it("has the four lights, each with its sun, three lamps and the rain", () => {
    expect(Object.keys(info.lights)).toEqual(catalog.lights);
    for (const l of Object.values(info.lights)) expect(l.toSun).toHaveLength(3);
    expect(info.lamps).toHaveLength(3);
    expect(info.drops.length).toBe(1500);
    expect(info.rings.length).toBe(70);
  });
  it("is a small self-contained model with the front strip and apron named", () => {
    const { bytes, json } = glb(`${dir}/street.glb`);
    expect(bytes).toBeLessThan(5 * 1024 * 1024);
    expect(JSON.stringify(json)).not.toContain('"uri"');
    const names = json.nodes.map((n) => n.name);
    expect(names).toContain("front");
    expect(names).toContain("apron");
  });
});
