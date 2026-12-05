import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PROMPTS } from "../../src/server/mango/prompts";

// What can be checked without Blender (CI has none): the demo follows the film contract the AI is told about, and the kit
// keeps the rules the app relies on. Drawing itself is checked on the Mac by `npm run blender:demo`.

const read = (f: string) => readFileSync(`engine-kit/blender/${f}`, "utf8");

describe("blender kit", () => {
  it("teaches places and never paper in the guides and the demo", () => {
    for (const f of ["guides/TECHNIQUE.md", "style/STYLE.md", "demo/film.py"]) expect(read(f), f).not.toMatch(/kit\.stage|"paper"|"workshop"/);
    expect(read("guides/TECHNIQUE.md")).toContain("kit.place(");
    expect(read("demo/film.py")).toMatch(/kit\.place\("city"/);
  });
  // Films made before this look still draw.
  it("keeps kit.stage with both of its old looks", () => {
    const kit = read("kit/kit.py");
    expect(kit).toContain('def stage(self, look="paper"');
    expect(kit).toContain('"workshop"');
    expect(kit).toMatch(/only for films made before/);
  });
  it("names every place, light, person, move, mood and object of the catalogue in the technique guide", () => {
    const c = JSON.parse(readFileSync("engine-kit/cartoon-world/catalog.json", "utf8")) as { places: string[]; lights: string[]; moves: string[]; moods: string[]; people: Record<string, unknown>; objects: Record<string, unknown> };
    const guide = read("guides/TECHNIQUE.md");
    for (const n of [...c.places, ...c.lights, ...c.moves, ...c.moods, ...Object.keys(c.people), ...Object.keys(c.objects)]) expect(guide, n).toMatch(new RegExp(`(?<![a-z-])${n}(?![a-z-])`));
  });
  it("has a demo that follows the film contract and makes no Blender text", () => {
    const film = read("demo/film.py");
    for (const part of [/^DUR = /m, /^EV = /m, /^TEXTS = /m, /^LINES = /m, /^def build\(kit\):/m, /^def update\(t, kit\):/m]) expect(film).toMatch(part);
    expect(film).not.toMatch(/"FONT"|fonts\.load|text_add/);
  });
  it("gives water in rock to the kit, and the guide says to use it", () => {
    expect(read("kit/kit.py")).toContain("def cracks(self, x0, x1, z0, z1");
    expect(read("guides/TECHNIQUE.md")).toContain("kit.cracks(");
  });
  it("carries the ground on below the cut, so no camera sees under it", () => {
    expect(read("kit/world.py")).toContain("floor = low - BELOW");
  });

  it("gives each crack patch its own pattern", () => {
    expect(read("kit/world.py")).toContain('random.Random(f"{x0:.2f} {z0:.2f}")');
  });

  // A film that spread its cracks with a wide gap got water drawn as thick blue pipes.
  it("never makes cracks thicker because they are farther apart", () => {
    expect(read("kit/world.py")).toContain("rnd.uniform(0.012, 0.028) * min(gap, 0.4) / 0.4");
  });
  // A film that drew its own borewell came out with floating, boxy parts: the kit gives them ready and the guide says so.
  it("gives the borewell and its parts ready, held by something, and the sandbox gets the file", () => {
    const parts = read("kit/borewell.py");
    for (const m of ["def set(self, depth", "def casing(", "def pump(", "def bucket(", "def chips("]) expect(parts).toContain(m);
    expect(read("kit/kit.py")).toContain("def borewell(self");
    expect(readFileSync("helper/blender/box.ts", "utf8")).toContain('"borewell.py"');
    for (const m of ["kit.borewell(", "hole.casing(", "hole.pump(", "hole.bucket(", "hole.chips(", "Before the owner sees it"]) expect(read("guides/TECHNIQUE.md")).toContain(m);
  });
  // A film may build an object we do not have. The demo crane shows the contract of its file.
  it("builds a film's own object, and the demo crane follows the contract", () => {
    expect(readFileSync("helper/blender/box.ts", "utf8")).toContain('"objects.py"');
    expect(read("kit/kit.py")).toContain("objects.exists(name)");
    expect(read("kit/run.py")).toContain('mode == "object"');
    const crane = readFileSync("engine-kit/cartoon-world/shows/obj_crane.py", "utf8");
    for (const part of [/^INFO = \{/m, /^def make\(kit\):/m, /"wheel_/, /"open_arm"/, /kit\.tube\(/, /"main_paint"/]) expect(crane).toMatch(part);
    expect(readFileSync("engine-kit/cartoon-world/shows/crane.py", "utf8")).toContain('kit.add("crane"');
  });
  it("exports an object's own parts only, in plain colours, before anybody is loaded", () => {
    const run = read("kit/run.py");
    for (const part of ["use_selection=True", "export_animations=False", "export_texcoords=False", "export_cameras=False", "export_lights=False"]) expect(run).toContain(part);
    expect(run.indexOf("export_scene.gltf")).toBeLessThan(run.indexOf('kit.person("hero"'));
    expect(run).not.toMatch(/export_extras=True/);
  });
  it("reads the owner's kept objects, ours winning on a name", () => {
    expect(read("kit/cast.py")).toContain('os.path.join(WORLD, "mine", "catalog.json")');
    expect(read("kit/cast.py")).toContain('self.catalog["objects"].setdefault(name, entry)');
  });
  // A film drew its own wet ground and dug well from flat slabs: an underground lake, and water in three blocks.
  it("gives a dug well, damp ground and see-through water ready", () => {
    const parts = read("kit/borewell.py");
    for (const m of ["def well(self, depth", "def groundwater(self, level", "alpha=SEE_THROUGH"]) expect(parts, m).toContain(m);
    expect(read("kit/kit.py")).toContain("well=None");
    expect(read("kit/world.py")).toContain("def ground(self, layers=None, holes=(), walls=True)");
    const guide = read("guides/TECHNIQUE.md");
    for (const m of ["well=(", "hole.well(", "hole.groundwater(", "Never lay a blue sheet"]) expect(guide, m).toContain(m);
  });
  it("moves a word caption up when a face is behind it", () => {
    expect(read("kit/kit.py")).toContain("WORD_Y_UP if self._face_at(");
  });
  it("digs a real pit and works a real hand pump: the kit has both and the guide says how", () => {
    const c = JSON.parse(readFileSync("engine-kit/cartoon-world/catalog.json", "utf8")) as { moves: string[]; objects: Record<string, { held?: string; opens?: boolean; spout?: number[]; swing?: { rest?: number } }> };
    expect(c.moves).toContain("pump");
    expect(c.objects["hand-pump"]).toMatchObject({ held: "handle", opens: true, spout: expect.any(Array), swing: { rest: expect.any(Number) } });
    for (const part of ["kit.digging(", "kit.pour(", "kit.stroke(", "hold=pump"]) expect(read("guides/TECHNIQUE.md"), part).toContain(part);
    expect(read("kit/cast.py")).toContain('if how == "handle":');
  });
  // The first drilling shot drove the rig out of the house, straight at the camera.
  it("places a drill rig over its hole, and brings vehicles in from the side", () => {
    expect(read("kit/cast.py")).toContain("def over(self, x, y, turn=90)");
    const guide = read("guides/TECHNIQUE.md");
    expect(guide).toContain("rig.over(");
    expect(guide).toContain("from the side, along x");
  });
  it("renames a frame into place only when it is whole, so a stopped batch leaves no half picture", () => {
    expect(read("kit/run.py")).toContain("os.replace(");
  });
  it("sets the render settings itself, after the film's own code, and refuses Blender text", () => {
    const run = read("kit/run.py");
    for (const s of ['"BLENDER_EEVEE"', "taa_render_samples = 16", '"Standard"', "1080", "1920", "Blender text objects are not allowed"]) expect(run, s).toContain(s);
    expect(run.indexOf("film.update(")).toBeLessThan(run.lastIndexOf("settings()"));
  });
  it("knows every place and every light of the catalogue, and no others", () => {
    const c = JSON.parse(readFileSync("engine-kit/cartoon-world/catalog.json", "utf8")) as { places: string[]; lights: string[] };
    const world = read("kit/world.py");
    const keys = (name: string) => [...(new RegExp(`^${name} = \\{$([\\s\\S]*?)^\\}$`, "m").exec(world)?.[1] ?? "").matchAll(/^ {4}"([a-z-]+)":/gm)].map((m) => m[1]);
    expect(c.places).toEqual(["street", "home", "village", "beach", "city", "datacentre", "underwater", "space"]);
    expect(keys("PLACES").sort()).toEqual([...c.places].sort());
    expect(c.lights).toEqual(["sunny", "rain", "evening", "night"]);
    expect(keys("LIGHTS")).toEqual(c.lights);
  });
  it("refuses open ground inside a home and says where it works", () => {
    expect(read("kit/world.py")).toMatch(/raise FilmError\(.*"home".*cut/);
  });
  // Frames are drawn in batches and in any order: the world may depend on the time asked for and on nothing else.
  it("builds the world without unseeded chance or simulation", () => {
    for (const f of ["kit/world.py", "kit/cast.py"]) expect(read(f), f).not.toMatch(/random\.(random|uniform|randint|choice)\(|ptcache|rigidbody|time\.time|frame_current/);
  });
  // A card standing in the scene is blurred, lit and hidden like any object there: the words must stay sharp.
  it("lays captions and labels over the finished picture instead of standing them in the scene", () => {
    const kit = read("kit/kit.py");
    expect(kit).not.toContain("CARD_DISTANCE");
    expect(kit).not.toMatch(/KitCard|KitLead|KitDot/);
    expect(kit).toContain("def draw_cards(self, path)");
  });
  it("names the objects that can open or reach when a film asks another one to", () => {
    const cast = read("kit/cast.py");
    expect(cast).toContain('cannot {what}. Objects that can: {", ".join(can)}.');
    expect(cast).toContain('{"open": "opens", "reach": "reaches"}[what]');
  });
  it("puts what people hold into their hands after the film's update and before the frame is drawn", () => {
    const kit = read("kit/kit.py");
    const after = kit.slice(kit.indexOf("def after_update"));
    expect(after.indexOf("view_layer.update()")).toBeGreaterThan(0);
    expect(after.indexOf(".hand_over()")).toBeGreaterThan(after.indexOf("view_layer.update()"));
  });
  it("gives a frame its name only after the words are on it", () => {
    const run = read("kit/run.py");
    const at = ["bpy.ops.render.render(", "kit.draw_cards(tmp)", "os.replace(tmp, path)"].map((x) => run.indexOf(x));
    expect(at.every((x) => x > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});

describe("what a 3D film's script is asked", () => {
  it("says a claim that holds only in some conditions with its condition", () => {
    expect(PROMPTS.treatment("blender-3d")).toContain("never state it as true everywhere");
    expect(PROMPTS.treatment("whiteboard")).not.toContain("never state it as true everywhere");
  });
  // A crank turned by itself while the man stood beside it: the kit puts hands on a film's own part.
  it("puts a hand on a point of the film's own part, after the film's update", () => {
    const cast = read("kit/cast.py");
    expect(cast).toMatch(/def set\(self, t,.*grab=None, grab_amount=1\.0\)/);
    expect(cast).toContain("def reach_hands(self)");
    expect(read("kit/kit.py")).toContain("p.reach_hands()");
  });
  it("tells the AI how real parts move, and to look at them close in time", () => {
    const guide = read("guides/TECHNIQUE.md");
    for (const s of ["grab=(left_point, right_point)", "grab_amount", "moves only while something on screen drives it", "passes through", "step 0.15"]) expect(guide).toContain(s);
  });
});
