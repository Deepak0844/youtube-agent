import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PROMPTS } from "@/server/mango/prompts";
import { seedsFor } from "@/server/mango/seeds";

// What the film's AI is told about the ready cut-open pieces.

const catalog = JSON.parse(readFileSync("engine-kit/cartoon-world/catalog.json", "utf8")) as { pieces: Record<string, { guide: string; parts: Record<string, unknown>; kit: string }> };
const browserKit = readFileSync("engine-kit/mango-world/kit/kit.js", "utf8");

describe("the pieces' guides", () => {
  for (const [name, p] of Object.entries(catalog.pieces)) {
    it(`has a guide for ${name} in both looks, naming every part`, () => {
      for (const kit of ["blender", "mango-world"]) {
        const file = `engine-kit/${kit}/guides/pieces/${p.guide}.md`;
        expect(existsSync(file), file).toBe(true);
        for (const part of Object.keys(p.parts)) expect(readFileSync(file, "utf8"), `${file} ${part}`).toContain(`\`${part}\``);
        expect(readFileSync(`engine-kit/${kit}/guides/TECHNIQUE.md`, "utf8")).toContain(`ref/guides/pieces/${p.guide}.md`);
      }
    });
  }
  it("tells the browser only methods the browser kit has, and no Blender", () => {
    for (const p of Object.values(catalog.pieces)) {
      const guide = readFileSync(`engine-kit/mango-world/guides/pieces/${p.guide}.md`, "utf8");
      expect(guide).not.toMatch(/bpy|kit\.[a-z]+_[a-z]/);
      for (const [, m] of guide.matchAll(/kit\.([a-zA-Z]+)\(/g)) expect(browserKit, m).toMatch(new RegExp(`^ {2}(async )?${m}\\(`, "m"));
    }
  });
  it("gives the drawing run the guides and a catalogue without the pieces' insides", async () => {
    const scratch = mkdtempSync(path.join(tmpdir(), "pieces-"));
    for (const style of ["blender-3d", "cartoon-world"] as const) {
      const seeds = await seedsFor("film", path.join(scratch, style), style);
      const guides = seeds.refDirs!.find((r) => r.to === "guides")!.from;
      expect(existsSync(path.join(guides, "pieces", "water-home.md")), style).toBe(true);
      const world = seeds.refDirs!.find((r) => r.to === "world")!.from;
      const seen = JSON.parse(readFileSync(path.join(world, "catalog.json"), "utf8")) as { pieces: Record<string, { kit: string }> };
      for (const p of Object.values(seen.pieces)) expect(Object.keys(p).sort()).toEqual(["guide", "kit", "what"]);
      // each look is told its own kit method's name
      expect(seen.pieces["water-home"]!.kit, style).toBe(style === "cartoon-world" ? "waterHome" : "water_home");
    }
    rmSync(scratch, { recursive: true, force: true });
  });
  it("names the pieces in a 3D treatment only", () => {
    expect(PROMPTS.treatment("blender-3d")).toContain("Ready cut-open pieces: water-home (");
    expect(PROMPTS.treatment("cartoon-world")).toContain("never with your own drawing of it.");
    expect(PROMPTS.treatment("whiteboard")).not.toContain("water-home");
  });
});
