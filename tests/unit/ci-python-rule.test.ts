import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// ADR 0018: Python may be in one image, the film sound container, and nowhere else.
const ci = readFileSync(".github/workflows/ci.yml", "utf8");

describe("the no-Python rule", () => {
  it("leaves exactly the sound image out of the check", () => {
    const skips = [...ci.matchAll(/^\s*\[ "\$tag" = "(aistudio-[a-z-]+)" \] \|\| images\+=\("\$tag"\)$/gm)].map((m) => m[1]);
    expect(skips).toEqual(["aistudio-mango-sound"]);
    expect(ci.match(/images\+=/g)).toHaveLength(1);
  });
  it("only that Dockerfile installs Python", () => {
    for (const f of readdirSync("infra").filter((x) => x.startsWith("Dockerfile.") && x !== "Dockerfile.mango-sound")) {
      expect(readFileSync(`infra/${f}`, "utf8"), f).not.toMatch(/^(FROM python|.*\bpip3? install\b|.*\bapt-get install\b.*\bpython3)/m);
    }
  });
});
