import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { KnownFailure } from "@/server/core/paid-call";
import { RendererUnavailable } from "@/server/mango/blender-renderer";
import { renderAndCheck, type CheckDeps } from "@/server/mango/check";

// A failure of the film goes to the AI's one fix round (which uses the owner's AI plan); a Mac that cannot draw must not.

async function checked(thrown: Error) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "bc-")));
  const workDir = path.join(root, "work");
  const filmDir = path.join(root, "film");
  mkdirSync(path.join(workDir, "film"), { recursive: true });
  mkdirSync(filmDir);
  writeFileSync(path.join(workDir, "film", "film.py"), "x");
  try {
    return await renderAndCheck({
      ctx: {}, videoId: "v", filmDir, workDir, outDir: path.join(root, "out"), size: "1080x1920", seconds: [60, 90], lang: "en", narration: "x",
      renderer: { run: async () => { throw thrown; }, finish: async () => { throw new Error("not reached"); } },
    } as unknown as CheckDeps);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("a 3D render that fails", () => {
  it("is a failed check when the film is at fault", async () => {
    expect(await checked(new KnownFailure("Blender used too much memory"))).toEqual({ finalPath: "", failures: ["Blender used too much memory"] });
  });
  it("stops the step, with no fix round, when the Mac cannot draw", async () => {
    await expect(checked(new RendererUnavailable("The render helper stopped. Press retry."))).rejects.toThrow(/Press retry/);
  });
});
