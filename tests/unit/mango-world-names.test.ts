import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// A film written for the Blender kit and one for the browser kit call the same names.

const python = readFileSync("engine-kit/blender/kit/kit.py", "utf8");
const browser = readFileSync("engine-kit/mango-world/kit/kit.js", "utf8");
/** Blender's own insides: a browser film has no use for them. */
const ONLY_BLENDER = new Set(["library", "stage", "from_bm", "after_update", "draw_cards", "check_all_placed"]);

const wanted = [...python.slice(python.indexOf("class Kit:")).matchAll(/^ {4}def ([a-z]\w*)\(/gm)]
  .map((m) => m[1]!)
  .filter((name) => !ONLY_BLENDER.has(name))
  .map((name) => name.replace(/_(\w)/g, (_, c: string) => c.toUpperCase()));
const missing = wanted.filter((name) => !new RegExp(`^ {2}(static |async )?${name}\\(`, "m").test(browser));

describe("the browser kit's names", () => {
  it("reads the Blender kit's public methods", () => {
    expect(wanted).toContain("setPts");
    expect(wanted.length).toBeGreaterThan(20);
  });
  // turned on when the last of them is ported (captions)
  it.todo(`has them all; still missing: ${missing.join(", ")}`);
});
