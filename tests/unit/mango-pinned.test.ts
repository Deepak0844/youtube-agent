import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The copied drawing and sound toolkit: exactly the pinned files, with its licence, and nothing edited by hand.
const KIT = "engine-kit/mango";
const manifest = JSON.parse(readFileSync(path.join(KIT, "MANIFEST.json"), "utf8")) as Record<string, string>;
const walk = (dir: string): string[] => readdirSync(path.join(KIT, dir), { withFileTypes: true }).flatMap((e) => {
  const rel = path.posix.join(dir, e.name);
  return e.name === "node_modules" || e.name === "__pycache__" ? [] : e.isDirectory() ? walk(rel) : [rel];
});
const OURS = new Set(["PINNED", "MANIFEST.json", "package.json", "package-lock.json"]);
const copied = () => walk(".").filter((f) => !OURS.has(f) && !f.startsWith("patches/"));

describe("pinned toolkit", () => {
  it("is the pinned commit, with its licence", () => {
    expect(readFileSync(path.join(KIT, "PINNED"), "utf8")).toMatch(/^439b98af[0-9a-f]{32}\n$/);
    expect(existsSync(path.join(KIT, "LICENSE"))).toBe(true);
    expect(existsSync(path.join(KIT, "LICENSES/MIT.txt"))).toBe(true);
  });
  it("holds exactly the files in the manifest, byte for byte", () => {
    expect(copied().sort()).toEqual(Object.keys(manifest).sort());
    for (const [file, sha] of Object.entries(manifest)) {
      expect(createHash("sha256").update(readFileSync(path.join(KIT, file))).digest("hex"), file).toBe(sha);
    }
  });
  it("carries the directing guides and the first style, whole, as the terminal reads them", () => {
    for (const f of ["guides/DIRECTOR.md", "guides/TECHNIQUE.md", "styles/iso-infographic/STYLE.md", "styles/iso-infographic/DEMO.md", "styles/iso-infographic/style.json", "styles/iso-infographic/poster.jpg", "styles/iso-infographic/demo/engine.js", "styles/iso-infographic/demo/film.js", "styles/iso-infographic/demo/mix.py", "styles/iso-infographic/demo/index.html"]) {
      expect(Object.keys(manifest), f).toContain(f);
    }
    expect(readFileSync(path.join(KIT, "guides/DIRECTOR.md"), "utf8")).toContain("## 11. Before you deliver");
    // The one exception is whiteboard's handwriting font (the film is drawn with it) and its licence text.
    expect(Object.keys(manifest).filter((f) => /demo\/(voices|music|stills|fonts)\//.test(f)).sort()).toEqual(["styles/whiteboard/demo/fonts/EMSTech.json", "styles/whiteboard/demo/fonts/OFL-ArchitectsDaughter.txt"]);
  });
  it("carries the whiteboard style with its drawing engine, handwriting font and credits", () => {
    for (const f of ["STYLE.md", "DEMO.md", "style.json", "poster.jpg", "demo/index.html", "demo/main.js", "demo/film.js", "demo/mix.py", "demo/engine/wb.js", "demo/fonts/EMSTech.json", "demo/fonts/OFL-ArchitectsDaughter.txt", "demo/CREDITS"]) {
      expect(Object.keys(manifest), f).toContain(`styles/whiteboard/${f}`);
    }
    expect(readFileSync(path.join(KIT, "styles/whiteboard/demo/fonts/EMSTech.json"), "utf8")).toContain("SIL Open Font License");
  });
  it("carries the picture styles whole: text, poster and the demo's own drawing code", () => {
    for (const slug of ["scifi-toon", "isometric-picture-book", "rubber-hose", "crayon-book", "risograph", "urban-sketch", "watercolor"]) {
      for (const f of ["STYLE.md", "DEMO.md", "style.json", "poster.jpg", "demo/index.html", "demo/main.js"]) expect(Object.keys(manifest), `${slug}/${f}`).toContain(`styles/${slug}/${f}`);
      expect(Object.keys(manifest).filter((f) => f.startsWith(`styles/${slug}/demo/`) && f.endsWith(".js")).length, slug).toBeGreaterThan(1);
    }
  });
  it("carries the three flat explainer styles with their text, poster and demo page", () => {
    for (const slug of ["sketchnote", "stick-explainer", "flat-space-explainer"]) {
      for (const f of ["STYLE.md", "DEMO.md", "style.json", "poster.jpg", "demo/index.html"]) expect(Object.keys(manifest), `${slug}/${f}`).toContain(`styles/${slug}/${f}`);
    }
    expect(Object.keys(manifest)).toContain("styles/sketchnote/demo/glyphs.json");
  });
  it("has no file over 2 MB", () => {
    for (const f of copied()) expect(statSync(path.join(KIT, f)).size, f).toBeLessThan(2 * 1024 * 1024);
  });
  it("names the original project only in its licence files", () => {
    for (const f of copied().filter((x) => x !== "LICENSE" && !x.startsWith("LICENSES/") && !/\.(woff2|ttf|jpg)$/.test(x))) {
      expect(readFileSync(path.join(KIT, f), "utf8"), f).not.toMatch(/lemo(?!mo|n)/i);
    }
  });
});
