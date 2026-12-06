import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { animiSeeds } from "@/server/animi/seeds";

let scratch: string;
beforeEach(() => { scratch = mkdtempSync(path.join(tmpdir(), "animi-seed-")); });
afterEach(() => rmSync(scratch, { recursive: true, force: true }));
const names = (dir: string) => readdirSync(dir).sort();

describe("animiSeeds", () => {
  it("gives the research only the directing guide and the style's words", async () => {
    const s = await animiSeeds("treatment", scratch, "clay");
    const to = Object.fromEntries(s.refDirs!.map((d) => [d.to, names(d.from)]));
    expect(to).toEqual({ guides: ["directing.md"], style: ["STYLE.md"] });
  });
  it("gives the drawing every guide, the style's folder and the sound library", async () => {
    const s = await animiSeeds("film", scratch, "felt");
    const dirs = Object.fromEntries(s.refDirs!.map((d) => [d.to, d.from]));
    expect(names(dirs.guides!)).toEqual(expect.arrayContaining(["workflow.md", "prompts.md", "compositing.md", "quality.md", "directing.md"]));
    expect(names(dirs.style!)).toEqual(expect.arrayContaining(["STYLE.md", "style.json", "prompts"]));
    expect(names(path.join(dirs.core!, "audio"))).toContain("sfx.py");
  });
});
