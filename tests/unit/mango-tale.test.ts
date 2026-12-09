import { describe, expect, it } from "vitest";
import { GENRES, lengthsFor, parseFilmRequest, suitsShape } from "@/server/core/film-form";
import { briefText, PROMPTS } from "@/server/mango/prompts";
import { shapeProblems, SIDECAR } from "@/server/mango/shape-check";
import { TALE_SAFETY, taleRules } from "@/server/mango/tale";

const asked = { topic: "Never lend salt at night", size: "1080x1920", seconds: [90, 120], lang: "ta", channelId: null, requestId: "0198f2a0-0000-7000-8000-000000000001", style: "shadow-puppet" };
const sidecar = JSON.stringify({ character: "Kamala", problem: "Someone knocks at night", ending: "Her son sees it behind her" });
const lines = (n: number, text = "Someone knocked on the old wooden door again.") => Array.from({ length: n }, (_, i) => ({ id: `n${i}`, text }));

describe("story genres", () => {
  it("offers five genres, each with the safety line", () => {
    expect(GENRES.map((g) => g.id)).toEqual(["horror", "mystery", "folk", "comedy", "drama"]);
    for (const g of GENRES) expect(taleRules(g.id)).toContain(TALE_SAFETY);
  });
  it("takes a story with a genre, and refuses the mixes that make no sense", () => {
    expect(parseFilmRequest({ ...asked, shape: "tale", genre: "horror" })).toMatchObject({ ok: true, value: { shape: "tale", genre: "horror" } });
    expect(parseFilmRequest({ ...asked, shape: "tale" })).toEqual({ ok: false, message: "Pick a genre for the story." });
    expect(parseFilmRequest({ ...asked, genre: "horror" })).toEqual({ ok: false, message: "A genre needs the story script type." });
    for (const style of ["cartoon-world", "blender-3d"]) expect(parseFilmRequest({ ...asked, seconds: [60, 90], style, shape: "tale", genre: "horror" })).toEqual({ ok: false, message: "A story needs a 2D look." });
    expect(parseFilmRequest({ ...asked, seconds: [12, 18], shape: "tale", genre: "horror" })).toEqual({ ok: false, message: "A story is at least 30 seconds." });
    expect(lengthsFor("shadow-puppet", "tale").map((l) => l.id)).toEqual(["30-60", "60-90", "90-120", "120-150"]);
    expect(suitsShape("shadow-puppet", "tale")).toBe(true);
  });
  it("asks for the story, not research or a search phrase", () => {
    const p = PROMPTS.treatment("shadow-puppet", { shape: "tale", genre: "horror", seconds: [90, 120] });
    expect(p).toContain(TALE_SAFETY);
    expect(p).not.toContain("Then research with WebSearch");
    const brief = briefText({ topic: "Salt", size: "1080x1920", seconds: [90, 120], lang: "ta", shape: "tale", genre: "horror" });
    expect(brief).toContain("Genre: Horror");
    expect(brief).not.toContain("common name");
  });
  it("checks the story file", () => {
    expect(SIDECAR.tale).toBe("film/STORY.json");
    expect(shapeProblems("tale", sidecar, lines(8))).toEqual([]);
    expect(shapeProblems("tale", null, lines(8))[0]).toContain("missing");
    expect(shapeProblems("tale", sidecar, lines(7))[0]).toContain("at least 8");
    expect(shapeProblems("tale", sidecar, lines(8, "word ".repeat(23).trim()))[0]).toContain("over 22 words");
    expect(shapeProblems("tale", sidecar, lines(8, "Subscribe for part two."))[0]).toContain("call to action");
  });
});

describe("a series part's brief", () => {
  const series = { id: "x", partNo: 2, partOf: 3, last: false, role: "next" as const, story: "Part 1: The knock" };
  const brief = { topic: "T", size: "1080x1920" as const, seconds: [60, 90] as [number, number], lang: "en" as const, shape: "tale" as const, genre: "horror" as const };
  it("ends on a cliffhanger until the last part", () => {
    expect(briefText({ ...brief, series })).toContain('Part 2 of 3 of a series');
    expect(briefText({ ...brief, series })).toContain('"Part 3 next" card');
    expect(briefText({ ...brief, series: { ...series, partNo: 3, last: true } })).toContain("resolve the story");
    expect(briefText({ ...brief, series: { ...series, partNo: 3, last: true } })).toContain("as tense as Part 1");
    expect(briefText({ ...brief, shape: "ladder", series })).not.toContain("cliffhanger");
  });
});
