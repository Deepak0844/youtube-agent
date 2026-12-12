import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const KIT = path.resolve("engine-kit/anything-3d/kit");
const real = () => readFileSync(path.join(KIT, "real.js"), "utf8");

describe("the real-look kit", () => {
  it("exports_the_names_the_guide_promises", () => {
    for (const n of ["stage", "mat", "shapes", "add", "people"]) expect(real()).toMatch(new RegExp(`export (const|async function|function) ${n}\\b`));
    for (const n of ["rbox", "lathe", "tube", "extrude", "airfoilWing"]) expect(real()).toContain(n);
    for (const n of ["hands", "silhouette", "far"]) expect(real()).toContain(n);
  });
  it("has_no_face_helper_for_people", () => {
    expect(real()).not.toMatch(/\bface\s*[:(]/i);
  });
  it("every_asset_it_names_is_bundled_and_licensed", () => {
    const named = [...real().matchAll(/['"`]([\w-]+\.(?:hdr|jpg))['"`]/g)].map((m) => m[1] as string);
    expect(named.length).toBeGreaterThan(5);
    const lic = readFileSync(path.join(KIT, "assets", "LICENSES.md"), "utf8");
    expect(lic).toContain("CC0");
    for (const f of new Set(named)) {
      expect(existsSync(path.join(KIT, "assets", f)), f).toBe(true);
      expect(lic, f).toContain(f.replace(/\.\w+$/, "").replace(/_[dn]$/, ""));
    }
  });
  it("names_the_file_when_an_asset_is_missing", () => {
    expect(real()).toContain("kit asset missing: ");
  });
  it("sets_colour_space_on_colour_maps_only", () => {
    expect(real()).toMatch(/srgb/i);
    expect(real()).toMatch(/normalMap/);
  });
});

describe("the starter page and the guide", () => {
  const page = () => readFileSync(path.resolve("engine-kit/anything-3d/starter/index.html"), "utf8");
  const guide = () => readFileSync(path.resolve("engine-kit/anything-3d/GUIDE.md"), "utf8");
  it("starter_imports_the_kit_and_keeps_the_page_contract", () => {
    expect(page()).toContain("./app/real.js");
    for (const k of ["window.DUR", "window.EV", "window.render", "window.READY"]) expect(page()).toContain(k);
  });
  it("guide_says_start_from_the_kit", () => {
    expect(guide()).toContain("Start from the kit");
    expect(guide()).toContain("./app/real.js");
  });
  it("guide_says_how_to_find_and_load_a_real_model", () => {
    for (const k of ["find_model", "get_model", "GLTFLoader", "front, side and back", "./assets/models/"]) expect(guide(), k).toContain(k);
  });
  it("the guide no longer tells the AI to curl Poly Haven", () => {
    for (const k of ["curl", "api.polyhaven.com", "dl.polyhaven.org"]) expect(guide(), k).not.toContain(k);
    expect(guide()).toMatch(/logo/i);
  });
  it("the guide tells the AI to skip toy-like models", () => {
    expect(guide()).toContain("Skip a cartoon, toy, low-poly or stylised model");
  });
  it("the guide makes a found real model the subject and keeps library models in the background", () => {
    expect(guide()).toContain("you must get_model it and build the film around it");
    expect(guide()).toContain("never for the subject or a real machine or vehicle");
    expect(guide()).toContain("say in a milestone which model you picked");
  });
  it("the kit-1 guide keeps its own Poly Haven steps", () => {
    const v1 = readFileSync(path.resolve("engine-kit/anything-3d/GUIDE-v1.md"), "utf8");
    for (const k of ["api.polyhaven.com/assets?t=models", "/files/<id>", "box_get"]) expect(v1, k).toContain(k);
    expect(v1).not.toContain("find_model");
  });
  it("guide_has_the_people_organic_and_simplify_rules", () => {
    expect(guide()).toContain("never a close face");
    expect(guide()).toContain("Never a hand-built full body");
    expect(guide()).toContain("simplify");
  });
  it("guide_keeps_the_look_rules_from_523", () => {
    expect(guide()).toContain("Look rules");
    expect(guide()).toContain("One idea per picture");
  });
});

describe("the guide and kit after the airplane test", () => {
  it("guide_forbids_hand_made_materials_and_flat_clouds", () => {
    const g = readFileSync(path.resolve("engine-kit/anything-3d/GUIDE.md"), "utf8");
    expect(g).toContain("Build every material with `mat.*`");
    expect(g).toContain("Never draw your own flat clouds");
  });
  it("stage_shows_the_real_sky_by_default", () => {
    expect(readFileSync(path.join(KIT, "real.js"), "utf8")).toMatch(/export async function stage\(\{ bg = "sky"/);
  });
  it("guide_asks_for_a_real_setting_and_camera_variety", () => {
    const g = readFileSync(path.resolve("engine-kit/anything-3d/GUIDE.md"), "utf8");
    expect(g).toContain("Every shot has a real setting");
    expect(g).toContain("Vary the camera");
  });
  it("textures_are_loaded_before_stage_returns_so_a_still_never_catches_them_empty", () => {
    const r = real();
    expect(r).toMatch(/loadAsync\(ASSETS \+ f\)/);
    expect(r).toMatch(/await Promise\.all/);
    expect(r).toContain("kit textures are not loaded");
    // tex() never starts its own load: it only clones what stage() already loaded
    expect(r).not.toMatch(/loader\.load\(/);
  });

  describe("ready-made sets", () => {
    const page = () => readFileSync(path.resolve("engine-kit/anything-3d/starter/index.html"), "utf8");
    const guide = () => readFileSync(path.resolve("engine-kit/anything-3d/GUIDE.md"), "utf8");
    const sets = () => readFileSync(path.join(KIT, "sets.js"), "utf8");
    it("exports_studio_room_outdoor_palettes_and_widen", () => {
      for (const n of ["studio", "room", "outdoor", "palettes", "widen"]) expect(sets()).toMatch(new RegExp(`export (const|function) ${n}\\b`));
      for (const n of ["warm", "cool", "fresh"]) expect(sets()).toContain(n + ":");
    });
    it("sets_use_the_kit_not_their_own_texture_loader", () => {
      expect(sets()).toContain('from "./real.js"');
      expect(sets()).not.toMatch(/TextureLoader/);
      expect(sets()).toMatch(/mat\.wood|mat\.stone/);
    });
    it("the_guide_tells_the_film_ai_to_start_from_a_set", () => {
      const g = guide();
      expect(g).toContain("./app/sets.js");
      expect(g).toMatch(/studio\(|room\(|outdoor\(/);
    });
    it("the_starter_page_stands_its_subject_on_a_set", () => {
      expect(page()).toContain("./app/sets.js");
      expect(page()).toContain("window.TEXTS");
      expect(page()).toContain("width:100%;height:100%");
    });
    it("real_supports_responsive_720p_and_2048_shadows_and_room_keeps_hdr_sky", () => {
      expect(real()).toContain("window.innerWidth || 1080");
      expect(real()).toContain("window.innerHeight || 1920");
      expect(real()).toContain("2048, 2048");
      expect(sets()).not.toContain('new THREE.Color("#cfe2f3")');
      expect(sets()).toContain("2048, 2048");
      expect(guide()).toContain("ref/kit/real.js");
      expect(guide()).toContain("ref/world/catalog.json");
      expect(guide()).toContain("window.TEXTS");
      expect(guide()).toContain("upper half");
    });
  });
});

describe("kit 2: the brighter look", () => {
  const guideText = () => readFileSync(path.resolve("engine-kit/anything-3d/GUIDE.md"), "utf8");
  it("exports paint, chrome, fitShadows and filmLight", () => {
    expect(real()).toMatch(/\bpaint:\s*\(/);
    expect(real()).toMatch(/\bchrome:\s*\(/);
    expect(real()).toMatch(/export function fitShadows\b/);
    expect(real()).toMatch(/export function filmLight\b/);
    expect(real()).toContain("HemisphereLight");
    expect(real()).toMatch(/exposure = 1\.12/);
  });
  it("the guide asks for real detail in bright, clean light", () => {
    expect(guideText()).toContain("Real detail in bright, clean light");
    expect(guideText()).not.toContain("never like a toy");
    expect(guideText()).toContain("filmLight");
  });
  it("the starter page uses the film light and fitted shadows", () => {
    const page = readFileSync(path.resolve("engine-kit/anything-3d/starter/index.html"), "utf8");
    expect(page).toContain("filmLight(");
    expect(page).toContain("fitShadows(");
  });
});

describe("the app's captions", () => {
  it("hide the word box when no word is spoken", () => {
    const c = readFileSync(path.resolve("engine-kit/anything-3d/starter/captions.js"), "utf8");
    expect(c).toMatch(/chip\.style\.display = hit \? "" : "none"/);
  });
});

describe("kit 2: detail parts", () => {
  const parts = () => readFileSync(path.join(KIT, "parts.js"), "utf8");
  const guideText = () => readFileSync(path.resolve("engine-kit/anything-3d/GUIDE.md"), "utf8");
  it("parts.js exports wheel, lamp, grille, panelLines", () => {
    for (const n of ["wheel", "lamp", "grille", "panelLines"]) expect(parts()).toMatch(new RegExp(`export function ${n}\\b`));
    expect(parts()).toContain('from "./real.js"');
  });
  it("the guide sets the detail floor", () => {
    expect(guideText()).toContain("no plain box as a visible part");
    expect(guideText()).toContain("lights with rims, mirrors, and wheels with tread and nuts");
    expect(guideText()).toContain("./app/parts.js");
  });
});

describe("kit 2: action tools", () => {
  const action = () => readFileSync(path.join(KIT, "action.js"), "utf8");
  it("action.js exports cutaway, wetMass, lumps, pour, liquid, flow, spin", () => {
    for (const n of ["cutaway", "wetMass", "lumps", "pour", "liquid", "flow", "spin"]) expect(action()).toMatch(new RegExp(`export function ${n}\\b`));
    expect(action()).not.toMatch(/Math\.random/);
  });
  it("the guide's action rules", () => {
    const g = readFileSync(path.resolve("engine-kit/anything-3d/GUIDE.md"), "utf8");
    expect(g).toContain("open it with the cut-away");
    expect(g).toContain("never floats");
    expect(g).toContain("./app/action.js");
  });
});

describe("anything-3d kit 2: the subject model", () => {
  const realJs = () => readFileSync(path.resolve("engine-kit/anything-3d/kit/real.js"), "utf8");
  const pieces = () => readFileSync(path.resolve("engine-kit/anything-3d/pieces/index.html"), "utf8");
  it("real.js loads the picked subject and reports its use to the app", () => {
    const s = realJs();
    expect(s).toContain("export async function loadSubject");
    expect(s).toContain("window.APP_SUBJECT");
    expect(s).toContain("pieceObjects");
    for (const k of ["hidden", "visibleShare", "onScreen"]) expect(s, k).toContain(k);
  });
  it("the pieces page draws front, side and back with numbered colours", () => {
    const s = pieces();
    expect(s).toContain("./subject.glb");
    expect(s).toContain("./pieces.json");
    expect(s).toContain("window.READY = true");
    expect(s).toContain("pieceObjects");
    expect(s).not.toContain("Math.random");
  });
});

describe("the stills tool reports the subject model", () => {
  it("writes subject-report.json from window.APP_SUBJECT", () => {
    const still = readFileSync(path.resolve("engine-kit/mango/core/render/still.mjs"), "utf8");
    expect(still).toContain("APP_SUBJECT");
    expect(still).toContain("subject-report.json");
  });
});

describe("the guide's subject model section", () => {
  it("explains loadSubject and the numbered pieces", () => {
    const g = readFileSync(path.resolve("engine-kit/anything-3d/GUIDE.md"), "utf8");
    expect(g).toContain("## The subject model");
    expect(g).toContain("loadSubject");
    expect(g).toContain("subject.hide(n)");
  });
});

describe("finding a subject model's pieces", () => {
  it("asks the loader for each node, so pieces that share one mesh are all found (proof film 6b2d8fe3: four tyres were lost)", () => {
    const real = readFileSync(path.join(KIT, "real.js"), "utf8");
    const pieces = readFileSync(path.resolve("engine-kit/anything-3d/pieces/index.html"), "utf8");
    expect(real).toContain('getDependency("node"');
    expect(real).toContain("export async function pieceObjects");
    expect(pieces).toContain("pieceObjects");
    for (const text of [real, pieces]) expect(text).not.toContain("associations.get(o)");
  });
  it("the model report is read-only and set once, so the film's own page code cannot swap in a fake one", () => {
    const real = readFileSync(path.join(KIT, "real.js"), "utf8");
    expect(real).toContain('Object.defineProperty(window, "APP_SUBJECT"');
    expect(real).toContain("configurable: false");
    expect(real).toContain("Object.freeze(");
    expect(real).not.toContain("window.APP_SUBJECT = {");
    expect(real).not.toContain("The app reads window.APP_SUBJECT");
  });
  it("a piece the page cannot find is not counted as hidden", () => {
    const real = readFileSync(path.join(KIT, "real.js"), "utf8");
    expect(real).toContain("pieces.filter((p) => p.obj && !shown(p.obj))");
  });
});

describe("part names a language version can translate", () => {
  it("the guide, the captions and the events tool are wired for it", () => {
    const guide = readFileSync(path.resolve("engine-kit/anything-3d/GUIDE.md"), "utf8");
    expect(guide).toContain('import { label } from "./app/labels.js"');
    expect(guide).toContain("label(");
    expect(readFileSync(path.resolve("engine-kit/anything-3d/starter/captions.js"), "utf8")).toContain("window.APP_VOICE_T");
    expect(readFileSync(path.resolve("engine-kit/mango/core/render/events.mjs"), "utf8")).toContain("APP_LABELS");
  });
});

describe("kit 2: filled places and tight framing", () => {
  const sets = () => readFileSync(path.join(KIT, "sets.js"), "utf8");
  const guide = () => readFileSync(path.resolve("engine-kit/anything-3d/GUIDE.md"), "utf8");
  it("sets.js offers a grey site ground and surround()", () => {
    expect(sets()).toMatch(/site: \{[^}]*floor: "#a8a49c"/);
    expect(sets()).toMatch(/export async function surround\b/);
    for (const p of ["site", "street", "farm", "home", "factory"]) expect(sets()).toContain(`${p}: {`);
    expect(sets()).toContain("camera = null");
  });
  it("every model surround() places is in the library", () => {
    const names = new Set([...sets().slice(sets().indexOf("const PLACES"), sets().indexOf("const loaded")).matchAll(/"([a-z-]+)"/g)].map((m) => m[1] as string));
    expect(names.size).toBeGreaterThan(15);
    for (const n of names) expect(existsSync(path.resolve("engine-kit/cartoon-world/models", `${n}.glb`)), n).toBe(true);
  });
  it("the old palettes keep their colours, so older films look the same", () => {
    expect(sets()).toContain('fresh: { wall: "#e7efe0", floor: "#9db98a"');
  });
  it("the guide asks for grey ground, a filled place and tight framing", () => {
    for (const k of ["palettes.site", "surround(scene", "camera: [x, z]", "fills at least half the picture", "a third of the picture", "Never cut off"]) expect(guide(), k).toContain(k);
  });
});

describe("pieces page camera", () => {
  it("sets near and far from the framing distance, and drops the stage's 120 m fog, so a model in centimetres is not cut away or faded out (blank pictures for an 82,800 unit tower)", () => {
    const page = readFileSync(path.resolve("engine-kit/anything-3d/pieces/index.html"), "utf8");
    expect(page).toMatch(/camera\.near = dist \/ 100; camera\.far = dist \* 20; camera\.updateProjectionMatrix\(\)/);
    expect(page.indexOf("camera.near")).toBeGreaterThan(page.indexOf("const dist ="));
    expect(page).toContain("scene.fog = null"); // stage() fades everything past 120 m into the backdrop: the pictures were empty
  });
});
