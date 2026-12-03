import { describe, expect, it } from "vitest";
import { FILM_STYLES, matchesLook, parseFilmRequest, STYLE_SUITS, stylePoster, stylesFor, suitsShape } from "@/server/core/film-form";
import { existsSync } from "node:fs";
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

describe("which styles suit a script type (a hint)", () => {
  it("only names real styles", () => {
    const ids = new Set<string>(FILM_STYLES.map((s) => s.id));
    for (const k of Object.keys(STYLE_SUITS)) expect(ids.has(k), k).toBe(true);
  });
  it("an explainer suits every style and keeps the list order", () => {
    expect(stylesFor("explain").map((s) => s.id)).toEqual(FILM_STYLES.map((s) => s.id));
    for (const s of FILM_STYLES) expect(suitsShape(s.id, "explain")).toBe(true);
  });
  it("a story lists crayon, rubber hose and toon first; a ladder lists the flat and iso styles first; nothing is removed", () => {
    const story = stylesFor("story");
    expect(story.slice(0, 3).map((s) => s.id).sort()).toEqual(["crayon-book", "rubber-hose", "scifi-toon"]);
    expect(story.filter((s) => s.suits)).toHaveLength(3);
    const ladder = stylesFor("ladder");
    expect(ladder.filter((s) => s.suits).map((s) => s.id)).toEqual(expect.arrayContaining(["whiteboard", "sketchnote", "stick-explainer", "flat-space-explainer", "iso-infographic"]));
    expect(ladder[0]!.suits).toBe(true);
    for (const list of [story, ladder]) expect(list.map((s) => s.id).sort()).toEqual(FILM_STYLES.map((s) => s.id).sort());
  });
  it("a style with no character does not suit a story, and an unknown style suits nothing but an explainer", () => {
    expect(suitsShape("flat-space-explainer", "story")).toBe(false);
    expect(suitsShape("risograph", "ladder")).toBe(false);
    expect(suitsShape("bogus", "ladder")).toBe(false);
    expect(suitsShape("bogus", "explain")).toBe(true);
  });
});

describe("the look search", () => {
  const find = (q: string) => FILM_STYLES.filter((s) => matchesLook(s, q)).map((s) => s.id);
  it("an empty search matches every look", () => {
    expect(find("")).toHaveLength(FILM_STYLES.length);
    expect(find("   ")).toHaveLength(FILM_STYLES.length);
  });
  it("matches words in the name or the description, ignoring case, and every word typed must be found", () => {
    expect(find("CARTOON")).toEqual(["blender-3d", "scifi-toon", "rubber-hose"]);
    expect(find("picture book")).toEqual(expect.arrayContaining(["crayon-book", "isometric-picture-book"]));
    expect(find("3d")).toEqual(["blender-3d"]);
    expect(find("blender")).toEqual(["blender-3d"]);
    expect(find("sketch")).toEqual(expect.arrayContaining(["urban-sketch", "sketchnote"]));
    expect(find("cartoon zzzz")).toEqual([]);
  });
  it("every look has a short description and a sample frame that exists", () => {
    for (const s of FILM_STYLES) {
      expect(s.note.length, s.id).toBeGreaterThan(5);
      expect(existsSync(`public${stylePoster(s.id)}`), s.id).toBe(true);
    }
  });
});

