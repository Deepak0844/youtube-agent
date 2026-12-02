import { describe, expect, it } from "vitest";
import { FILM_STYLES, parseFilmRequest } from "@/server/core/film-form";
import { briefText, PROMPTS } from "@/server/mango/prompts";

const asked = { topic: "How a lock works", size: "1080x1920", seconds: [60, 90], lang: "en", channelId: null, requestId: "0198f2a0-0000-7000-8000-000000000001" };

describe("film styles in the form", () => {
  it("lists the ten picture styles after the first three, in a stable order", () => {
    expect(FILM_STYLES.map((s) => s.id)).toEqual(["iso-infographic", "whiteboard", "blender-3d", "scifi-toon", "isometric-picture-book", "rubber-hose", "crayon-book", "risograph", "urban-sketch", "watercolor", "sketchnote", "stick-explainer", "flat-space-explainer"]);
  });
  it("accepts every listed style and refuses an unknown one", () => {
    for (const s of FILM_STYLES) expect(parseFilmRequest({ ...asked, style: s.id }), s.id).toMatchObject({ ok: true });
    expect(parseFilmRequest({ ...asked, style: "bogus" })).toMatchObject({ ok: false });
  });
  it("every 2D style tells the drawing run where its code is, and the brief names its label", () => {
    for (const s of FILM_STYLES.filter((x) => x.id !== "blender-3d")) {
      expect(PROMPTS.build(false, s.id as never), s.id).toContain("ref/style/demo");
      expect(briefText({ topic: "T", size: "1080x1920", seconds: [30, 60], lang: "en", style: s.id }).split("\n")[0], s.id).toBe(`Style: ${s.label}`);
    }
  });
  it("the ten new styles are told to copy the demo's own code and fetch fonts", () => {
    for (const id of ["scifi-toon", "isometric-picture-book", "rubber-hose", "crayon-book", "risograph", "urban-sketch", "watercolor", "sketchnote", "stick-explainer", "flat-space-explainer"] as const) {
      const p = PROMPTS.look(id);
      expect(p, id).toContain("copy them with copy_from_ref into film/");
      expect(p, id).toContain("fetch_font");
    }
  });
});
