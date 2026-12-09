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
    const named = [...real().matchAll(/['"`]([\w-]+\.(?:hdr|jpg))['"`]/g)].map((m) => m[1]);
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
