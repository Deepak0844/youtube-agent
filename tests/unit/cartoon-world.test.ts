import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The model library of the cartoon world, checked without Blender (CI has none): a GLB file says what is in it in a JSON
// header, which is read here directly. How the models look is judged from engine-kit/cartoon-world/sheets.

const DIR = "engine-kit/cartoon-world";
const MB = 1024 * 1024;

interface Glb {
  nodes?: { name?: string }[];
  skins?: { joints: number[] }[];
  animations?: { name?: string }[];
  buffers?: { uri?: string }[];
  images?: { uri?: string }[];
}
interface Catalog {
  people: Record<string, { file: string; outfits: string[] }>;
  objects: Record<string, { file: string; size: [number, number, number]; colours: string[]; wheels: boolean }>;
  moves: string[];
  moods: string[];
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
    const listed = [...Object.values(c.people), ...Object.values(c.objects)].map((e) => e.file).sort();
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
    for (const p of people) expect(bones(glb(p.file)), p.file).toEqual(hero);
  });
  it("has every movement in the hero's file", () => {
    const c = catalog();
    expect(c.moves).toEqual(["stand", "walk", "run", "wave", "point", "think", "shock", "happy", "carry", "dig", "hammer", "sit", "climb", "slip"]);
    expect((glb(c.people.hero!.file).animations ?? []).map((a) => a.name).sort()).toEqual([...c.moves].sort());
  });
  it("gives every person a face for every mood and parts for every outfit", () => {
    const c = catalog();
    expect(c.moods).toEqual(["happy", "worried", "shocked", "angry", "tired"]);
    for (const [who, p] of Object.entries(c.people)) {
      const all = names(glb(p.file));
      for (const m of c.moods) expect(all.some((n) => n.startsWith(`mood_${m}`)), `${who} ${m}`).toBe(true);
      for (const o of p.outfits) expect(all.some((n) => n.startsWith(`outfit_${o}_`)), `${who} ${o}`).toBe(true);
    }
    expect(c.people.hero!.outfits).toEqual(["everyday", "work", "rain"]);
  });
  it("keeps the scripts that made the models", () => {
    for (const f of ["common.py", "person.py"]) expect(existsSync(`${DIR}/build/${f}`), f).toBe(true);
  });
});
