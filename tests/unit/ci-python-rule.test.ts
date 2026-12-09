import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// ADR 0018: Python may be in two images, the film sound container and the film box (owner, 2026-12-09), and nowhere else.
const ci = readFileSync(".github/workflows/ci.yml", "utf8");

describe("the no-Python rule", () => {
  it("leaves exactly the sound and box images out of the check", () => {
    const line = ci.split("\n").find((l) => l.includes("images+="))!;
    expect([...line.matchAll(/"(ytstudio-[a-z-]+)"/g)].map((m) => m[1])).toEqual(["ytstudio-mango-sound", "ytstudio-box"]);
    expect(ci.match(/images\+=/g)).toHaveLength(1);
  });
  it("only those Dockerfiles install Python", () => {
    for (const f of readdirSync("infra").filter((x) => x.startsWith("Dockerfile.") && x !== "Dockerfile.mango-sound" && x !== "Dockerfile.box")) {
      expect(readFileSync(`infra/${f}`, "utf8"), f).not.toMatch(/^(FROM python|.*\bpip3? install\b|.*\bapt-get install\b.*\bpython3)/m);
    }
  });
});
