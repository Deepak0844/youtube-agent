import { describe, expect, it } from "vitest";
import { filmImageAliases } from "@/server/render/image-aliases";

describe("filmImageAliases", () => {
  it("tags the fresh build with the drawing and sound names .env runs", () => {
    expect(filmImageAliases("A=1\nMANGO_RENDER_IMAGE=ytstudio-mango-render:dev\nMANGO_SOUND_IMAGE=ytstudio-mango-sound:dev\n")).toEqual([
      { built: "aistudio-mango-render:dev", alias: "ytstudio-mango-render:dev" },
      { built: "aistudio-mango-sound:dev", alias: "ytstudio-mango-sound:dev" },
    ]);
  });
  it("needs nothing when .env sets no name, the default name, or a commented line", () => {
    expect(filmImageAliases("# MANGO_RENDER_IMAGE=x:1\nMANGO_SOUND_IMAGE=aistudio-mango-sound:dev\n")).toEqual([]);
  });
  it("skips a pinned digest or an invalid name instead of tagging it", () => {
    expect(filmImageAliases("MANGO_RENDER_IMAGE=repo/img@sha256:abc\nMANGO_SOUND_IMAGE=--bad\n")).toEqual([]);
  });
});
