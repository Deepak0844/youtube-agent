import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("line endings", () => {
  it(".gitattributes keeps Linux line endings on every computer, except the licence files", () => {
    const text = readFileSync(".gitattributes", "utf8");
    expect(text).toContain("* text=auto eol=lf");
    expect(text).toContain("infra/render/fonts/OFL-*.txt -text");
  });
  it("no shell script in the repo holds a carriage return (a Linux container could not run it)", () => {
    const files = execFileSync("git", ["ls-files", "*.sh"], { encoding: "utf8" }).split("\n").filter(Boolean);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toContain("\r");
  });
});
