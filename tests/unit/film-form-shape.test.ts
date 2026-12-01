import { describe, expect, it } from "vitest";
import { parseFilmRequest } from "@/server/core/film-form";
import { briefText, type FilmBrief } from "@/server/mango/prompts";

const asked = { topic: "How a lock works", size: "1080x1920", seconds: [60, 90], lang: "en", channelId: null, requestId: "0198f2a0-0000-7000-8000-000000000001" };
const hook = { text: "If you lock a door with a stick, you have a lock.", formula: "invention-ladder" };

describe("film form: ladder shape", () => {
  it("carries the shape, niche and hook into the brief", () => {
    const r = parseFilmRequest({ ...asked, shape: "ladder", niche: "objects", hook });
    expect(r).toMatchObject({ ok: true, value: { shape: "ladder", niche: "objects", hook } });
  });
  it("a request without them is exactly what it was before", () => {
    const r = parseFilmRequest(asked);
    expect(r).toEqual({ ok: true, value: { ...asked, seconds: [60, 90] } });
  });
  it("refuses an unknown shape, a 201-character hook, and a hook without the ladder shape", () => {
    expect(parseFilmRequest({ ...asked, shape: "bogus" })).toMatchObject({ ok: false });
    expect(parseFilmRequest({ ...asked, shape: "ladder", hook: { ...hook, text: "x".repeat(201) } })).toMatchObject({ ok: false });
    expect(parseFilmRequest({ ...asked, hook })).toEqual({ ok: false, message: "A topic area or a hook needs the ladder shape." });
  });
});

describe("brief text: ladder shape", () => {
  const base: FilmBrief = { topic: "How a lock works", size: "1080x1920", seconds: [60, 90], lang: "en" };
  it("is unchanged for a brief with no shape", () => {
    expect(briefText(base)).not.toMatch(/Script shape|Opening hook/);
  });
  it("names the shape, niche and hook for a ladder", () => {
    const t = briefText({ ...base, shape: "ladder", niche: "objects", hook });
    expect(t).toContain("Script shape: ladder (objects)");
    expect(t).toContain(`Opening hook (use it as the first narration line): ${hook.text}`);
  });
});
