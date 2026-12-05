import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The model library of the cartoon world, checked without Blender (CI has none): a GLB file says what is in it in a JSON
// header, which is read here directly. How the models look is judged from engine-kit/cartoon-world/sheets.

const DIR = "engine-kit/cartoon-world";
const MB = 1024 * 1024;

interface Glb {
  nodes?: { name?: string; mesh?: number; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  meshes?: { primitives: { attributes: { POSITION: number } }[] }[];
  accessors?: { min?: number[]; max?: number[] }[];
  skins?: { joints: number[] }[];
  animations?: { name?: string }[];
  buffers?: { uri?: string }[];
  images?: { uri?: string }[];
}
interface Catalog {
  people: Record<string, { file: string; outfits: string[]; files?: Record<string, string> }>;
  objects: Record<string, { file: string; size: [number, number, number]; colours: string[]; wheels: boolean; group: string; opens: boolean; reaches: boolean; swing?: { axis: string; closed: number; open: number }; held?: string }>;
  moves: string[];
  animals?: Record<string, { file: string }>;
  moods: string[];
  pieces?: Record<string, { file: string }>;
}

const catalog = () => JSON.parse(readFileSync(`${DIR}/catalog.json`, "utf8")) as Catalog;
const models = () => readdirSync(`${DIR}/models`).filter((f) => f.endsWith(".glb"));
function glb(file: string): Glb {
  const b = readFileSync(`${DIR}/models/${file}`);
  expect(b.toString("latin1", 0, 4), file).toBe("glTF");
  expect(b.toString("latin1", 16, 20), file).toBe("JSON");
  return JSON.parse(b.toString("utf8", 20, 20 + b.readUInt32LE(12))) as Glb;
}
const names = (g: Glb) => (g.nodes ?? []).map((n) => n.name ?? "");
const bones = (g: Glb) => (g.skins?.[0]?.joints ?? []).map((i) => g.nodes![i]!.name).sort();

describe("the cartoon world library", () => {
  it("has a file for every catalogue entry, and no model that is not in the catalogue", () => {
    const c = catalog();
    const listed = [...Object.values(c.people), ...Object.values(c.objects), ...Object.values(c.pieces ?? {}), ...Object.values(c.animals ?? {})].flatMap((e) => [e.file, ...Object.values("files" in e ? (e.files ?? {}) : {})]).sort();
    expect(new Set(listed).size).toBe(listed.length);
    expect(models().sort()).toEqual(listed);
  });
  it("keeps every model under 1.5 MB and the library under 25 MB", () => {
    const sizes = models().map((f) => [f, statSync(`${DIR}/models/${f}`).size] as const);
    expect(sizes.filter(([, n]) => n > 1.5 * MB)).toEqual([]);
    expect(sizes.reduce((a, [, n]) => a + n, 0)).toBeLessThan(25 * MB);
  });
  it("has no model that points at a file outside itself", () => {
    for (const f of models()) expect([...(glb(f).buffers ?? []), ...(glb(f).images ?? [])].filter((x) => x.uri !== undefined), f).toEqual([]);
  });
  it("gives every person the same bones", () => {
    const people = Object.values(catalog().people);
    const hero = bones(glb(catalog().people.hero!.file));
    for (const b of ["root", "hips", "spine", "chest", "neck", "head", ...["shoulder", "upperarm", "forearm", "hand", "thigh", "shin", "foot", "eye"].flatMap((n) => [`${n}.L`, `${n}.R`])]) expect(hero).toContain(b);
    for (const p of people) for (const f of [p.file, ...Object.values(p.files ?? {})]) expect(bones(glb(f)), f).toEqual(hero);
  });
  it("has every movement in the hero's file", () => {
    const c = catalog();
    expect(c.moves).toEqual(["stand", "walk", "run", "wave", "point", "think", "shock", "happy", "carry", "dig", "hammer", "pump", "sit", "climb", "slip", "swim", "float"]);
    expect((glb(c.people.hero!.file).animations ?? []).map((a) => a.name).sort()).toEqual([...c.moves].sort());
  });
  it("gives every person a face for every mood and parts for every outfit", () => {
    const c = catalog();
    expect(c.moods).toEqual(["happy", "worried", "shocked", "angry", "tired"]);
    for (const [who, p] of Object.entries(c.people)) {
      for (const o of p.outfits) {
        const file = p.files?.[o] ?? p.file;
        const all = names(glb(file));
        for (const m of c.moods) expect(all.some((n) => n.startsWith(`mood_${m}`)), `${who} ${o} ${m}`).toBe(true);
        expect(all.some((n) => n.startsWith(`outfit_${o}_`)), `${who} ${o}`).toBe(true);
      }
    }
    expect(c.people.hero!.outfits).toEqual(["everyday", "work", "rain", "diver", "astronaut"]);
    expect(c.people.hero!.files).toEqual({ diver: "person-hero-diver.glb", astronaut: "person-hero-astronaut.glb" });
    for (const f of Object.values(c.people.hero!.files!)) expect(glb(f).animations ?? [], f).toEqual([]);
  });
  it("holds every name of the Indian set", () => {
    const c = catalog();
    const of = (group: string) => Object.entries(c.objects).filter(([, o]) => o.group === group).map(([n]) => n).sort();
    const list = (s: string) => s.split(" ").sort();
    expect(Object.keys(c.people).sort()).toEqual(list("hero grandmother worker shopkeeper child farmer"));
    expect(of("vehicles")).toEqual(list("auto car bus lorry drill-lorry motorbike bicycle boat"));
    expect(of("plants")).toEqual(list("neem bush coconut banana grass-patch crop-row palm-small"));
    expect(of("buildings")).toEqual(list("house-a house-b house-c house-village shop apartment hut wall light-pole bus-stop traffic-light tower"));
    expect(of("things")).toEqual(list("bucket pot hand-pump tap pipe pipe-bend water-tank ladder shovel hammer barrel cone sign-board table chair sofa shelf bed stove fridge ceiling-fan lamp window-frame well rock workshop"));
    expect(c.objects.workshop).toMatchObject({ stand: [0.6, 1.0, 0.22] }); // where kit.engine stands in it
    expect(of("space")).toEqual(["globe"]); // part of the space place
    expect(Object.values(c.objects).filter((o) => !["vehicles", "plants", "buildings", "things", "space"].includes(o.group))).toEqual([]);
  });
  it("gives every house and vehicle at least three colours, and a material they change", () => {
    for (const [n, o] of Object.entries(catalog().objects)) {
      if (o.group !== "vehicles" && !/^(house|shop|apartment|hut)/.test(n)) continue;
      expect(o.colours.length, n).toBeGreaterThanOrEqual(3);
      expect(readFileSync(`${DIR}/models/${o.file}`).includes('"name":"main_'), n).toBe(true);
    }
  });
  it("has the moving parts it says it has", () => {
    const objects = Object.entries(catalog().objects);
    expect(objects.filter(([, o]) => o.opens).map(([n]) => n).sort()).toEqual(["drill-lorry", "hand-pump", "house-a", "house-c"]);
    expect(objects.filter(([, o]) => o.reaches).map(([n]) => n)).toEqual(["drill-lorry"]);
    for (const [n, o] of objects) {
      const parts = names(glb(o.file));
      expect(parts.some((p) => p.startsWith("open_")), n).toBe(o.opens);
      expect(o.swing !== undefined, n).toBe(o.opens);
      expect(parts.some((p) => p.startsWith("reach_")), n).toBe(o.reaches);
      expect(parts.some((p) => p.startsWith("wheel")), n).toBe(o.wheels);
    }
  });
  // The sizes are what the AI places things by.
  it("gives every object's real size in metres: across, deep, high", () => {
    for (const [n, o] of Object.entries(catalog().objects)) {
      const g = glb(o.file);
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (const node of (g.nodes ?? []).filter((x) => x.mesh !== undefined)) {
        expect([node.rotation, node.scale], `${n} ${node.name}`).toEqual([undefined, undefined]);
        for (const p of g.meshes![node.mesh!]!.primitives) {
          const a = g.accessors![p.attributes.POSITION]!;
          for (const i of [0, 1, 2]) {
            min[i] = Math.min(min[i]!, a.min![i]! + (node.translation?.[i] ?? 0));
            max[i] = Math.max(max[i]!, a.max![i]! + (node.translation?.[i] ?? 0));
          }
        }
      }
      const size = [max[0]! - min[0]!, max[2]! - min[2]!, max[1]! - min[1]!]; // a GLB has Y up
      for (const i of [0, 1, 2]) expect(Math.abs(size[i]! - o.size[i]!), `${n} ${size.map((x) => x.toFixed(2)).join(" x ")}`).toBeLessThan(0.02);
    }
  });
  it("keeps the scripts that made the models", () => {
    for (const f of ["common.py", "person.py", "people.py", "vehicles.py", "plants.py", "buildings.py", "things.py"]) expect(existsSync(`${DIR}/build/${f}`), f).toBe(true);
  });
});
