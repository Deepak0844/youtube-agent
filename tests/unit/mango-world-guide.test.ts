import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// What the AI reads to write a browser film: it may only name what the browser kit has.

const guide = readFileSync("engine-kit/mango-world/guides/TECHNIQUE.md", "utf8");
const kit = readFileSync("engine-kit/mango-world/kit/kit.js", "utf8");
const demoNote = readFileSync("engine-kit/mango-world/style/DEMO.md", "utf8");

const called = [...new Set([...guide.matchAll(/\bkit\.([a-zA-Z]\w*)\(/g)].map((m) => m[1]!))];

describe("the browser film guide", () => {
  it("calls only what the browser kit has", () => {
    expect(called).toContain("place");
    expect(called.filter((name) => !new RegExp(`^ {2}(static |async )?${name}\\(`, "m").test(kit))).toEqual([]);
  });
  it("says nothing of the Blender way", () => {
    for (const text of [guide, demoNote]) {
      for (const word of ["bpy", "film.py", "object_check", "bmesh", "from_bm", "hide_render"]) expect(text).not.toContain(word);
    }
  });
  it("tells the film to await what loads", () => {
    for (const name of ["place", "add", "person", "borewell"]) expect(guide).toContain(`await kit.${name}(`);
  });
  it("says cyl turns in radians", () => {
    expect(guide).toMatch(/rot[^.\n]*radians/);
  });
});
