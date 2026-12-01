import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// What can be checked without Blender (CI has none): the demo follows the film contract the AI is told about, and the kit
// keeps the rules the app relies on. Drawing itself is checked on the Mac by `npm run blender:demo`.

const read = (f: string) => readFileSync(`engine-kit/blender/${f}`, "utf8");

describe("blender kit", () => {
  // Owner's choice after the first film: its dark glowing room looked machine-made.
  it("gives films two tested backgrounds, squared paper by default, and the guides say so", () => {
    const kit = read("kit/kit.py");
    expect(kit).toContain('def stage(self, look="paper"');
    expect(kit).toContain('"workshop"');
    for (const f of ["guides/TECHNIQUE.md", "style/STYLE.md"]) {
      const text = read(f);
      expect(text, f).toContain('kit.stage("paper"');
      expect(text, f).toContain('kit.stage("workshop"');
    }
  });
  it("has a demo that follows the film contract and makes no Blender text", () => {
    const film = read("demo/film.py");
    for (const part of [/^DUR = /m, /^EV = /m, /^TEXTS = /m, /^def build\(kit\):/m, /^def update\(t, kit\):/m]) expect(film).toMatch(part);
    expect(film).not.toMatch(/"FONT"|fonts\.load|text_add/);
  });
  it("renames a frame into place only when it is whole, so a stopped batch leaves no half picture", () => {
    expect(read("kit/run.py")).toContain("os.replace(");
  });
  it("sets the render settings itself, after the film's own code, and refuses Blender text", () => {
    const run = read("kit/run.py");
    for (const s of ['"BLENDER_EEVEE"', "taa_render_samples = 16", '"Standard"', "1080", "1920", "Blender text objects are not allowed"]) expect(run, s).toContain(s);
    expect(run.indexOf("film.update(")).toBeLessThan(run.lastIndexOf("settings()"));
  });
});
