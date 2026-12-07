import { describe, expect, it } from "vitest";
import { shapeProblems, SIDECAR } from "@/server/mango/shape-check";
import { PROMPTS } from "@/server/mango/prompts";
import { parseFilmRequest, suitsShape } from "@/server/core/film-form";

const lines = [
  { id: "n01", text: "What gets wetter the more it dries?" },
  { id: "n02", text: "Think about your bathroom." },
  { id: "n03", text: "It is a towel." },
  { id: "n04", text: "Comment your guess below." },
];
const file = (o: Record<string, unknown> = {}) => JSON.stringify({ question: "n01", reveal: "n03", ask: "n04", answer: "towel", forChildren: false, ...o });
const check = (o: Record<string, unknown> = {}, l = lines) => shapeProblems("riddle", file(o), l);

describe("riddle shape", () => {
  it("passes_a_good_riddle", () => {
    expect(SIDECAR.riddle).toBe("film/RIDDLE.json");
    expect(check()).toEqual([]);
  });
  it("opens_on_the_question_and_ends_on_the_ask", () => {
    expect(check({ question: "n02" })[0]).toContain("first line");
    expect(check({ ask: "n02" })[0]).toContain("last line");
    expect(check({ reveal: "n01" })[0]).toContain("reveal");
    expect(check({ reveal: "nope" })[0]).toContain("reveal");
  });
  it("never_says_the_answer_before_the_reveal", () => {
    expect(check({}, [lines[0]!, { id: "n02", text: "A TOWEL maybe?" }, ...lines.slice(2)])[0]).toContain("before the reveal");
  });
  it("never_asks_children_for_a_comment", () => {
    expect(check({ forChildren: true })[0]).toContain("out loud");
    expect(check({ forChildren: true }, [...lines.slice(0, 3), { id: "n04", text: "Say it out loud!" }])).toEqual([]);
  });
  it("says_what_is_wrong_with_a_bad_file", () => {
    expect(shapeProblems("riddle", "x", lines)[0]).toContain("not valid JSON");
    expect(shapeProblems("riddle", null, lines)[0]).toContain("missing");
  });
  it("is_asked_for_in_the_treatment_with_research_kept", () => {
    const p = PROMPTS.treatment("whiteboard", { shape: "riddle" });
    for (const need of ["RIDDLE", "film/RIDDLE.json", "WebSearch"]) expect(p).toContain(need);
    expect(PROMPTS.treatment("whiteboard", {})).not.toContain("RIDDLE");
  });
  it("is_a_form_choice_that_suits_every_look", () => {
    expect(suitsShape("whiteboard", "riddle")).toBe(true);
    const base = { topic: "t", size: "1080x1920", lang: "en", channelId: null, requestId: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91", shape: "riddle" };
    expect(parseFilmRequest({ ...base, seconds: [12, 18] }).ok).toBe(true);
    expect(parseFilmRequest({ ...base, seconds: [15, 30] }).ok).toBe(false);
  });
});
