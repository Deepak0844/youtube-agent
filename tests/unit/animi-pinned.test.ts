import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The copied stop-motion toolkit: exactly the pinned files, with its licence, and nothing edited by hand.
const KIT = "engine-kit/animi";
const manifest = JSON.parse(readFileSync(path.join(KIT, "MANIFEST.json"), "utf8")) as Record<string, string>;
const walk = (dir: string): string[] => readdirSync(path.join(KIT, dir), { withFileTypes: true }).flatMap((e) => {
  const rel = path.posix.join(dir, e.name);
  return e.name === "__pycache__" ? [] : e.isDirectory() ? walk(rel) : [rel];
});
const copied = () => walk(".").filter((f) => f !== "PINNED" && f !== "MANIFEST.json");
const STYLES = ["clay", "papercraft", "tin", "felt", "cardboard", "wood", "crochet", "fabric"];

describe("pinned stop-motion toolkit", () => {
  it("is the pinned commit, with its licence (non-commercial, personal use)", () => {
    expect(readFileSync(path.join(KIT, "PINNED"), "utf8")).toMatch(/^13f11846[0-9a-f]{32}\n$/);
    expect(existsSync(path.join(KIT, "LICENSE"))).toBe(true);
    expect(readFileSync(path.join(KIT, "LICENSE"), "utf8")).toContain("CC BY-NC 4.0");
  });
  it("holds exactly the files in the manifest, byte for byte", () => {
    expect(copied().sort()).toEqual(Object.keys(manifest).sort());
    for (const [file, sha] of Object.entries(manifest)) {
      expect(createHash("sha256").update(readFileSync(path.join(KIT, file))).digest("hex"), file).toBe(sha);
    }
  });
  it("carries the eight styles whole: guide, settings and prompts (every style but tin has a poster)", () => {
    for (const slug of STYLES) {
      for (const f of ["STYLE.md", "style.json", "prompts/character.txt", "prompts/bg.txt"]) expect(Object.keys(manifest), `${slug}/${f}`).toContain(`styles/${slug}/${f}`);
    }
    expect(Object.keys(manifest)).toContain("styles/_common/_rules.txt");
    expect(Object.keys(manifest)).toContain("styles/clay/ref/texture.jpg"); // the end-card plates use it, where a style has one
  });
  it("carries the tools and guides, without the review page or any shell tool", () => {
    for (const f of ["tools/animi.py", "tools/layers.py", "tools/film_template.py", "tools/bookends.py", "references/directing.md", "references/quality.md"]) expect(Object.keys(manifest), f).toContain(f);
    expect(Object.keys(manifest).filter((f) => /review\.py|\.sh$/.test(f))).toEqual([]);
  });
  it("leaves out the style example pictures and the instrument downloader", () => {
    expect(Object.keys(manifest).filter((f) => /\.png$/.test(f) || /^styles\/[^/]+\/ref\/(?!texture\.jpg)/.test(f) || /fetch_instruments|instruments\.json/.test(f))).toEqual([]);
  });
  it("has no file over 1 MB", () => {
    for (const f of copied()) expect(statSync(path.join(KIT, f)).size, f).toBeLessThan(1024 * 1024);
  });
  it("names the original project only in its licence file", () => {
    for (const f of copied().filter((x) => x !== "LICENSE" && !/\.(jpg|png)$/.test(x))) {
      expect(readFileSync(path.join(KIT, f), "utf8"), f).not.toMatch(/lemo(?!mo|n)/i);
    }
  });
});
