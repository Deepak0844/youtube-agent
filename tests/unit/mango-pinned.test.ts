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
  it("has no file over 2 MB", () => {
    for (const f of copied()) expect(statSync(path.join(KIT, f)).size, f).toBeLessThan(2 * 1024 * 1024);
  });
  it("names the original project only in its licence files", () => {
    for (const f of copied().filter((x) => x !== "LICENSE" && !x.startsWith("LICENSES/") && !/\.(woff2|ttf)$/.test(x))) {
      expect(readFileSync(path.join(KIT, f), "utf8"), f).not.toMatch(/lemo(?!mo)/i);
    }
  });
});
