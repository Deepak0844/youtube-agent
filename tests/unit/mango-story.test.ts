import { describe, expect, it } from "vitest";
import { parseStory, storyProblems, type Story } from "@/server/mango/story";
import { shapeProblems } from "@/server/mango/shape-check";

const story: Story = { character: "A small ant", problem: "She falls in the river", moral: "Kindness comes back to you." };
const lines = (...t: string[]) => t.map((text, i) => ({ id: `n${i + 1}`, text }));
const four = lines("The ant was thirsty.", "She fell into the river.", "A dove dropped a leaf.", "Kindness comes back to you.");

describe("kids story check", () => {
  it("passes a short story with a moral", () => expect(storyProblems({ story, lines: four })).toEqual([]));
  it("fails with fewer than 4 lines", () => expect(storyProblems({ story, lines: four.slice(0, 3) })[0]).toContain("at least 4"));
  it("fails a line over 22 words", () => {
    const long = lines("one", "two", "three", Array.from({ length: 23 }, (_, i) => `w${i}`).join(" "));
    expect(storyProblems({ story, lines: long }).join(" ")).toContain("over 22 words");
  });
  it("fails a moral that is not a sentence", () => expect(storyProblems({ story: { ...story, moral: "Kind" }, lines: four })[0]).toContain("moral"));
  it("fails a call to action", () => expect(storyProblems({ story, lines: lines(...four.map((l) => l.text), "Subscribe for more stories.") }).join(" ")).toContain("call to action"));
});

describe("parseStory", () => {
  it("accepts the shape and rejects bad JSON, extra keys and empty fields", () => {
    expect(parseStory(JSON.stringify(story))).toMatchObject({ ok: true });
    expect(parseStory("{x")).toMatchObject({ ok: false });
    expect(parseStory(JSON.stringify({ ...story, extra: 1 }))).toMatchObject({ ok: false });
    expect(parseStory(JSON.stringify({ ...story, moral: " " }))).toMatchObject({ ok: false });
  });
});

describe("shapeProblems", () => {
  it("says a missing file is missing, for both shapes", () => {
    expect(shapeProblems("story", null, four)[0]).toContain("film/STORY.json is missing");
    expect(shapeProblems("ladder", "", four)[0]).toContain("film/TURNS.json is missing");
  });
  it("routes a ladder to the ladder check and a story to the story check", () => {
    expect(shapeProblems("story", JSON.stringify(story), four)).toEqual([]);
    expect(shapeProblems("ladder", JSON.stringify(story), four)[0]).toContain("film/TURNS.json is not");
  });
});
