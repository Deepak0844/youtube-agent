import { describe, expect, it } from "vitest";
import { parseFilmForm, parseFilmRequest } from "@/server/core/film-form";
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

describe("film form: kids story shape", () => {
  it("accepts the story shape and the 15 to 30 second length for it", () => {
    expect(parseFilmRequest({ ...asked, shape: "story", seconds: [15, 30] })).toMatchObject({ ok: true, value: { shape: "story", seconds: [15, 30] } });
  });
  it("refuses 15 to 30 seconds for any other shape, and a hook or niche on a story", () => {
    expect(parseFilmRequest({ ...asked, seconds: [15, 30] })).toEqual({ ok: false, message: "A 15 to 30 second film must be a kids story." });
    expect(parseFilmRequest({ ...asked, shape: "ladder", seconds: [15, 30] })).toMatchObject({ ok: false });
    expect(parseFilmRequest({ ...asked, shape: "story", niche: "objects" })).toMatchObject({ ok: false });
  });
});

describe("film form fields for the hook", () => {
  const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ topic: "T", size: "1080x1920", length: "60-90", lang: "en", requestId: asked.requestId, ...o })) f.set(k, v); return f; };
  it("reads the hook fields and ignores a whitespace-only hook", () => {
    expect(parseFilmForm(form({ shape: "ladder", niche: "objects", hookText: hook.text, hookFormula: hook.formula, hookTextEn: "English" }))).toMatchObject({ ok: true, value: { hook: { ...hook, textEn: "English" } } });
    expect(parseFilmForm(form({ hookText: "   ", hookFormula: "x" }))).toMatchObject({ ok: true });
  });
  it("says what is wrong when the hook has no formula", () => {
    expect(parseFilmForm(form({ shape: "ladder", hookText: hook.text, hookFormula: "" }))).toEqual({ ok: false, message: "Pick a hook from the list." });
  });
});

describe("brief text: ladder shape", () => {
  const base: FilmBrief = { topic: "How a lock works", size: "1080x1920", seconds: [60, 90], lang: "en" };
  it("is unchanged for a brief with no shape", () => {
    expect(briefText(base)).not.toMatch(/Script shape|Opening hook/);
  });
  it("asks for the topic's search name in the first line when no hook is picked", () => {
    expect(briefText(base)).toContain("within the first 3 seconds");
    expect(briefText({ ...base, shape: "ladder", niche: "objects", hook })).not.toContain("First narration line:");
  });
  it("names the shape, niche and hook for a ladder", () => {
    const t = briefText({ ...base, shape: "ladder", niche: "objects", hook });
    expect(t).toContain("Script shape: ladder (objects)");
    expect(t).toContain(`Opening hook (use it as the first narration line): ${hook.text}`);
  });
});

describe("film form: quick hook length", () => {
  it("accepts 12 to 18 seconds for an explainer or a ladder", () => {
    expect(parseFilmRequest({ ...asked, seconds: [12, 18] })).toMatchObject({ ok: true, value: { seconds: [12, 18] } });
    expect(parseFilmRequest({ ...asked, shape: "ladder", seconds: [12, 18] })).toMatchObject({ ok: true });
  });
  it("refuses it for a kids story", () => {
    expect(parseFilmRequest({ ...asked, shape: "story", seconds: [12, 18] })).toEqual({ ok: false, message: "A 12 to 18 second film cannot be a kids story." });
  });
});

describe("film form: show me test pictures first", () => {
  const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ topic: "T", size: "1080x1920", length: "60-90", lang: "en", requestId: asked.requestId, ...o })) f.set(k, v); return f; };
  it("is read for the browser cartoon world", () => {
    expect(parseFilmForm(form({ style: "cartoon-world", checkPictures: "on" }))).toMatchObject({ ok: true, value: { checkPictures: true } });
    expect(parseFilmRequest({ ...asked, style: "cartoon-world", checkPictures: true })).toMatchObject({ ok: true, value: { checkPictures: true } });
  });
  it("is saved as nothing when the box is off, and for every other look", () => {
    for (const r of [parseFilmForm(form({ style: "cartoon-world" })), parseFilmForm(form({ style: "whiteboard", checkPictures: "on" })), parseFilmRequest({ ...asked, style: "blender-3d", checkPictures: true }), parseFilmRequest({ ...asked, style: "cartoon-world", checkPictures: false })]) {
      if (!r.ok) throw new Error(r.message);
      expect("checkPictures" in r.value).toBe(false);
    }
  });
});
