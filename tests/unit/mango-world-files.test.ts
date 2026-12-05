import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkPlace, trafficX } from "../../engine-kit/mango-world/kit/maths.js";

// What the exporter wrote for the browser (npx tsx scripts/mango-world.ts export <place>). CI has no Blender.

const dir = "engine-kit/mango-world/places";
const catalog = JSON.parse(readFileSync("engine-kit/cartoon-world/catalog.json", "utf8")) as { objects: Record<string, unknown>; lights: string[]; placeLights: Record<string, string[]> };
const OLD = ["street", "home", "village", "beach", "city"]; // the five first places: rain, and many library things
const ROOMS = ["home", "datacentre", "underwater", "space"]; // no open ground

/** The JSON part of a .glb file. */
function glb(file: string) {
  const b = readFileSync(file);
  expect(b.subarray(0, 4).toString()).toBe("glTF");
  return { bytes: b.length, json: JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()) as { nodes: { name: string }[] } };
}

type Info = {
  puts: { name: string }[];
  lamps: number[][];
  drops: number[][];
  rings: number[][];
  lights: Record<string, { toSun: number[]; materials: Record<string, { rough: number }> }>;
  ground?: { half: number; layers: [string, number][]; front: { name: string; colour: number[] }; stones: Record<string, unknown> };
};
const places = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
const info = (place: string) => JSON.parse(readFileSync(`${dir}/${place}.json`, "utf8")) as Info;

it("has the street and the village", () => {
  expect(places).toEqual(expect.arrayContaining(["street", "village"]));
});

describe.each(places)("the exported %s", (place) => {
  const here = info(place);
  it("puts only things the library has", () => {
    if (OLD.includes(place)) expect(here.puts.length).toBeGreaterThan(5);
    for (const p of here.puts) expect(Object.keys(catalog.objects), p.name).toContain(p.name);
  });
  it("has its own lights, each with its sun, and the rain where it rains", () => {
    expect(Object.keys(here.lights)).toEqual(catalog.placeLights[place]);
    for (const l of Object.values(here.lights)) expect(l.toSun).toHaveLength(3);
    if (!OLD.includes(place)) return;
    expect(here.drops.length).toBe(1500);
    expect(here.rings.length).toBe(70);
  });
  it("says how its ground is cut open, if it is outdoors", () => {
    if (ROOMS.includes(place)) return expect(here.ground).toBeUndefined();
    expect(here.ground!.half).toBe(17);
    expect(here.ground!.front.colour).toHaveLength(3);
    for (const [kind] of here.ground!.layers) expect(Object.keys(here.ground!.stones)).toContain(kind);
  });
  it("is a small self-contained model", () => {
    const { bytes, json } = glb(`${dir}/${place}.glb`);
    expect(bytes).toBeLessThan(5 * 1024 * 1024);
    expect(JSON.stringify(json)).not.toContain('"uri"');
    if (!ROOMS.includes(place)) expect(json.nodes.map((n) => n.name)).toEqual(expect.arrayContaining(["front", "apron"]));
  });
});

it("makes the wet road darker only in rain", () => {
  const { lights } = info("street");
  expect(lights.rain!.materials.road_asphalt!.rough).toBe(0.22);
  expect(lights.sunny!.materials).toEqual({});
});

describe("a place asked for wrongly", () => {
  // the words are the Blender kit's own (world.make)
  it("is refused as the Blender kit refuses it", () => {
    expect(() => checkPlace("home", 1, 8)).toThrow('"home" is a room and has no open ground: leave out cut, or use street, village, beach or city.');
    expect(() => checkPlace("street", 0, 0)).toThrow("kit.place needs a size above 0 and a cut of 0 or more.");
    expect(() => checkPlace("home", 1, 0)).not.toThrow();
  });
});

it("gives the home its lamps only when it is dark, and walls that cast no shadow", () => {
  const home = JSON.parse(readFileSync(`${dir}/home.json`, "utf8")) as { noShadow: string[]; moving: { kind: string }[]; lights: Record<string, { room: unknown[] }> };
  expect(home.lights.sunny!.room).toHaveLength(0);
  for (const dark of ["rain", "evening", "night"]) expect(home.lights[dark]!.room).toHaveLength(4);
  expect(home.noShadow).toEqual(expect.arrayContaining(["floor", "ceiling", "side"]));
  expect(home.moving).toEqual([expect.objectContaining({ kind: "fan" })]);
});

it("drives the city's far traffic as the Blender kit does", () => {
  // printed by world.Traffic's own sum
  const at = (t: number) => [0, 1, 2, 3, 4].map((i) => trafficX(i, 5, 7, 5, t));
  at(0).forEach((x, i) => expect(x).toBeCloseTo([-37, -16.5, -3.4, 17.1, 30.2][i]!, 4));
  expect(at(13.5)[0]).toBeCloseTo(-26.5, 4);
});

it("gives the data centre its lamps, its rack door, its points and what a film sets", () => {
  const dc = JSON.parse(readFileSync(`${dir}/datacentre.json`, "utf8")) as { moving: { kind: string; at?: unknown[]; name?: string }[]; points: Record<string, number[]>; sets: Record<string, number> };
  expect(dc.moving.map((m) => m.kind).sort()).toEqual(["lamps", "rack-door"]);
  expect(dc.moving.find((m) => m.kind === "lamps")!.at).toHaveLength(138);
  expect(Object.keys(dc.points).sort()).toEqual(["cooling", "door", "door-rack", "empty-bay"]);
  expect(dc.sets).toEqual({ busy: 0.5, door: 0 });
  expect(glb(`${dir}/datacentre.glb`).json.nodes.map((n) => n.name)).toContain("rackdoor");
});
