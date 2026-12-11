import { describe, expect, it } from "vitest";
import { findingsNotes, kitBypass, lineTimes, lookTimes, parseFindings, reviewPrompt } from "@/server/mango/review";

describe("director check helpers", () => {
  const L = lineTimes({ n02: 5, n01: 0 }, { n01: 4, n02: 3 });
  it("takes each line at its middle and near its end, in time order", () => {
    expect(L).toEqual([{ id: "n01", t: 2 }, { id: "n01", t: 3.6 }, { id: "n02", t: 6.5 }, { id: "n02", t: 7.7 }]);
  });
  it("reads a findings list, and anything else is not checked", () => {
    expect(parseFindings("[]")).toEqual([]);
    expect(parseFindings('```json\n[{"line":"n01","wrong":"a","show":"b"}]\n```')).toEqual([{ line: "n01", wrong: "a", show: "b" }]);
    for (const bad of ["looks fine", "[{}]", "", null, undefined]) expect(parseFindings(bad)).toBeNull();
  });
  it("writes the fault and what to show", () => {
    expect(findingsNotes([{ line: "n03", wrong: "no ferry", show: "a ferry" }])).toContain("n03: no ferry. Show: a ferry");
  });
  it("shows the opening, the ending and the picked moments in story order", () => {
    expect(lookTimes([6, 3, 3], L)).toEqual([2, 3, 6, 7.7]);
    expect(lookTimes([27.5, 12.4, 3.5], [])).toEqual([3.5, 12.4, 27.5]);
    expect(lookTimes([1, 2.5, 3, 4, 5, 6], L)).toHaveLength(6);
  });
  it("asks whether the problem could already be solved", () => {
    expect(reviewPrompt("a tunnel")).toMatch(/Topic: a tunnel[\s\S]*already solve the problem[\s\S]*JSON only/);
  });
  it("adds the realism checklist for Anything in 3D only", () => {
    const open = reviewPrompt("a kettle", "anything-3d");
    expect(open).toMatch(/one second/);
    expect(open).toMatch(/close cartoon face/);
    expect(open).toMatch(/spheres/);
    expect(open).toMatch(/JSON only/);
    expect(reviewPrompt("a kettle")).toBe(reviewPrompt("a kettle", "cartoon-world"));
    expect(reviewPrompt("a kettle")).not.toMatch(/spheres/);
  });
});

describe("kitBypass", () => {
  const raw = (n: number) => Array.from({ length: n }, (_, i) => `const m${i} = new THREE.MeshStandardMaterial({ color: "#fff" });`).join("\n");
  const kit = (n: number) => Array.from({ length: n }, (_, i) => `const k${i} = mat.steel("#ccc");`).join("\n");
  it("flags a page that builds most materials by hand", () => {
    const f = kitBypass([raw(14) + kit(1)]);
    expect(f).toMatchObject({ line: "kit" });
    expect(f!.wrong).toMatch(/14/);
    expect(f!.show).toMatch(/mat\./);
  });
  it("lets a page that mostly uses the kit through, and counts across files", () => {
    expect(kitBypass([kit(10) + raw(3)])).toBeNull();
    expect(kitBypass([raw(4), raw(4) + kit(1)])).toMatchObject({ line: "kit" });
  });
  it("ignores a page with only a few hand-made materials", () => {
    expect(kitBypass([raw(5)])).toBeNull();
    expect(kitBypass([])).toBeNull();
  });
  it("flags a studio backdrop colour with no floor, even when every material is from the kit", () => {
    const page = kit(8) + '\nconst { scene } = await stage({ bg: "#c9cdd3", cam: [3, 0.3, 12], look: [0, 0, 0], fov: 40 });';
    const f = kitBypass([page]);
    expect(f).toMatchObject({ line: "kit" });
    expect(f!.wrong).toMatch(/flat colour/);
    expect(f!.show).toMatch(/sky|room|cabin|ground/);
  });
  it("lets a coloured backdrop through when there is a floor, and the sky always", () => {
    expect(kitBypass([kit(8) + '\nawait stage({ bg: "#d9dde2", floor: mat.wood([8, 8]), cam: [0, 3, 20] });'])).toBeNull();
    expect(kitBypass([kit(8) + '\nawait stage({ bg: "sky", cam: [0, 3, 20] });'])).toBeNull();
    expect(kitBypass([kit(8) + '\nawait stage({ cam: [0, 3, 20] });'])).toBeNull();
  });
  it("lets a coloured backdrop through when a ready-made set is called", () => {
    const page = kit(8) + '\nawait stage({ bg: "#cfe2f3", cam: [0, 3, 20] });\nroom(scene, { palette: palettes.warm });';
    expect(kitBypass([page])).toBeNull();
    expect(kitBypass([kit(8) + '\nawait stage({ bg: "#cfe2f3", cam: [0, 3, 20] });\nstudio(scene);'])).toBeNull();
  });
  it("says both reasons in one finding", () => {
    const f = kitBypass([raw(14) + '\nawait stage({ bg: "#c9cdd3", cam: [3, 0, 12] });']);
    expect(f!.wrong).toMatch(/14 materials by hand/);
    expect(f!.wrong).toMatch(/flat colour/);
  });
  it("realism checklist names the flat backdrop", () => {
    expect(reviewPrompt("x", "anything-3d")).toMatch(/flat plain colour backdrop/);
  });
  it("does not count the kit's own file or comments", () => {
    expect(kitBypass(["// new THREE.MeshStandardMaterial( is not allowed\n" + kit(3)])).toBeNull();
  });
  it("parses stage options with nested braces and recognises aliased room/studio/outdoor scenes", () => {
    expect(kitBypass([kit(8) + '\nawait stage({ fog: { near: 5 }, bg: "#c9cdd3", cam: [0, 2, 10] });'])!.wrong).toMatch(/flat colour/);
    expect(kitBypass([kit(8) + '\nawait stage({ bg: "#cfe2f3", cam: [0, 3, 20] });\nroom(world.scene, { palette: palettes.warm });'])).toBeNull();
  });
});

describe("kit 2 materials and logos", () => {
  const raw = (n: number) => Array.from({ length: n }, (_, i) => `const m${i} = new THREE.MeshStandardMaterial({ color: "#fff" });`).join("\n");
  it("kitBypass counts paint and chrome as kit materials", () => {
    const paint = Array.from({ length: 3 }, (_, i) => `const p${i} = mat.paint("#f39c12");`).join("\n") + `\nconst c = mat.chrome();`;
    expect(kitBypass([raw(7) + paint])).toBeNull();
  });
  it("the anything-3d review flags a visible brand logo or name", () => {
    expect(reviewPrompt("a truck", "anything-3d")).toContain("brand logo or name");
    expect(reviewPrompt("a truck")).not.toContain("brand logo or name");
  });
});

