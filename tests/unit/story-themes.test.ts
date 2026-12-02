import { describe, expect, it } from "vitest";
import { parseFilmForm, parseFilmRequest, STORY_THEMES } from "@/server/core/film-form";
import { parseStoryIdeas, STORY_IDEAS_SYSTEM, STORY_IDEAS_WANTED, storyIdeasPrompt } from "@/server/core/story-ideas";
import { briefText, PROMPTS } from "@/server/mango/prompts";
import { STORY_RULES, storyRules } from "@/server/mango/story";

const asked = { topic: "The Ant and the Dove", size: "1080x1920", seconds: [15, 30], lang: "en", channelId: null, requestId: "0198f2a0-0000-7000-8000-000000000001" };

describe("story theme in the brief", () => {
  it("is accepted for a story and refused for any other shape or an unknown theme", () => {
    for (const t of STORY_THEMES) expect(parseFilmRequest({ ...asked, shape: "story", theme: t.id }), t.id).toMatchObject({ ok: true, value: { theme: t.id } });
    expect(parseFilmRequest({ ...asked, seconds: [60, 90], theme: "kindness" })).toEqual({ ok: false, message: "A story theme needs the kids story shape." });
    expect(parseFilmRequest({ ...asked, seconds: [60, 90], shape: "ladder", theme: "kindness" })).toMatchObject({ ok: false });
    expect(parseFilmRequest({ ...asked, shape: "story", theme: "bogus" })).toMatchObject({ ok: false });
  });
  it("is read from the form", () => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ topic: "T", size: "1080x1920", length: "15-30", lang: "en", requestId: asked.requestId, shape: "story", theme: "honesty" })) f.set(k, v);
    expect(parseFilmForm(f)).toMatchObject({ ok: true, value: { shape: "story", theme: "honesty" } });
  });
  it("is named in the brief", () => {
    expect(briefText({ topic: "T", size: "1080x1920", seconds: [15, 30], lang: "en", shape: "story", theme: "honesty" })).toContain("Story theme: honesty");
  });
});

describe("story prompt with a theme", () => {
  it("adds the moral when a theme is chosen and is the plain story rules when not", () => {
    expect(storyRules()).toBe(STORY_RULES);
    expect(storyRules("honesty")).toContain("honesty: telling the truth, even when it is hard");
    expect(storyRules("habits")).toContain("any health claim in the story must be sourced");
    expect(PROMPTS.treatment(undefined, { shape: "story", theme: "courage" })).toContain("courage: doing the right thing while afraid");
    expect(PROMPTS.treatment(undefined, { shape: "story" })).not.toContain("The story's moral is about");
  });
  it("leaves the explainer and ladder prompts alone", () => {
    expect(PROMPTS.treatment(undefined, { shape: "ladder", niche: "objects", theme: "kindness" })).not.toContain("moral is about");
    expect(PROMPTS.treatment()).toContain("Do not turn it into a problem story");
  });
});

describe("story idea suggestions", () => {
  it("the prompt takes only the theme and the language, asks for a mix of fables and originals, and has no free text", () => {
    const p = storyIdeasPrompt({ theme: "kindness", lang: "ta" });
    expect(p.system).toBe(STORY_IDEAS_SYSTEM);
    for (const need of ["kindness: a kind act comes back to you", "public-domain fables", "at least one of each", "Tamil", "ONLY JSON"]) expect(p.user).toContain(need);
    expect(p.user).not.toContain("<<<DATA");
  });
  const idea = (title: string, extra: Record<string, unknown> = {}) => ({ title, line: `${title} happens.`, source: "fable", ...extra });
  it("reads bare and fenced JSON, an array, and JSON inside prose with other brackets", () => {
    const j = JSON.stringify({ ideas: [idea("The Ant and the Dove")] });
    expect(parseStoryIdeas(j)).toEqual([idea("The Ant and the Dove")]);
    expect(parseStoryIdeas("Here:\n```json\n" + j + "\n```")).toHaveLength(1);
    expect(parseStoryIdeas(JSON.stringify([idea("A")]))).toHaveLength(1);
    expect(parseStoryIdeas("Ideas [4] below: " + j + " enjoy [now]")).toHaveLength(1);
  });
  it("caps at 4, drops incomplete, over-long and duplicate ideas, defaults the source to original and strips angle brackets", () => {
    const many = Array.from({ length: 6 }, (_, i) => idea(`Story ${i}`));
    expect(parseStoryIdeas(JSON.stringify({ ideas: many }))).toHaveLength(STORY_IDEAS_WANTED);
    const out = parseStoryIdeas(JSON.stringify({ ideas: [{ title: "x" }, idea("T".repeat(61)), idea("The Lion"), idea("the lion"), idea("Fox <b>tale</b>", { source: "weird" })] }));
    expect(out.map((o) => o.title)).toEqual(["The Lion", "Fox btale/b"]);
    expect(out[1]!.source).toBe("original");
  });
  it("gives [] for anything that is not JSON", () => {
    for (const t of ["", "sorry", "{broken", "{}", "[]"]) expect(parseStoryIdeas(t), t).toEqual([]);
  });
});
