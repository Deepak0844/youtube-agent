import { PROMPTS } from "@/server/mango/prompts";
import { ladderBlock } from "@/server/mango/ladder-packs";
import { describe, expect, it } from "vitest";
import { ladderProblems, parseTurns, type Turns } from "@/server/mango/ladder";

const turn = (n: number) => ({ line: `n${n + 1}`, problem: `problem ${n}`, fix: `fix ${n}` });
const turns = (n: number): Turns => ({ turns: Array.from({ length: n }, (_, i) => turn(i + 1)), payoff: "This is a lock." });
// The given opening lines, padded so every turn of the longest ladder here has a line to point at.
const lines = (...t: string[]) => [...t, ...Array.from({ length: 8 }, (_, i) => `filler ${i}`)].map((text, i) => ({ id: `n${i + 1}`, text }));

// The owner sent scripts back for a joke that hid what happened and a last line with a new comparison.
describe("the ladder script's own check", () => {
  it("asks for plain problem lines and a payoff with nothing new in it", async () => {
    const { LADDER_RULES } = await import("@/server/mango/ladder-packs");
    expect(LADDER_RULES).toContain("says plainly what physically happened");
    expect(LADDER_RULES).toContain("brings in no new comparison");
    expect(LADDER_RULES).toContain("A real documented event is optional");
    expect(LADDER_RULES).toContain("A line holds one idea");
    expect(LADDER_RULES).toContain("share words that mean different things");
  });
});

// The rules once dictated "That really happened.", and every film ended its real event on that flat sentence.
describe("the ladder's real-event line", () => {
  it("is asked what the event meant for people, not a sentence vouching for it", () => {
    const rules = PROMPTS.treatment("blender-3d", { shape: "ladder", niche: "objects" });
    expect(rules).not.toContain('and say "That really happened."');
    expect(rules).toContain("what it meant for people");
  });
});

describe("ladder structure check", () => {
  it("passes a valid 5-turn ladder with a named payoff", () => {
    expect(ladderProblems({ turns: turns(5), lines: lines("If you wedge a door, you have a lock.", "But it slips.") })).toEqual([]);
  });
  it("fails with 3 turns", () => {
    expect(ladderProblems({ turns: turns(3), lines: lines("a") })[0]).toContain("at least 4 turns");
    expect(ladderProblems({ turns: turns(2), lines: lines("a"), minTurns: 2 })).toEqual([]); // a quick-hook film holds two
  });
  it.each(["Subscribe for more", "Comment below what you think", "Follow for part two", "Like and share"])("fails a call to action: %s", (cta) => {
    expect(ladderProblems({ turns: turns(5), lines: lines("If you wedge a door, you have a lock.", cta) }).join(" ")).toContain("call to action");
  });
  it("fails when the first line is not the hook, and compares Tamil NFC-normalised and trimmed", () => {
    const hook = { text: "நீங்கள் ஒரு கதவை அடைத்தால், உங்களிடம் பூட்டு இருக்கிறது.", formula: "invention-ladder" };
    expect(ladderProblems({ turns: turns(5), lines: lines("Something else."), hook })[0]).toContain("must be the chosen hook");
    expect(ladderProblems({ turns: turns(5), lines: lines(`  ${hook.text.normalize("NFD")} `), hook })).toEqual([]);
  });
  it("does not fail on case, quotes, punctuation or spacing in the first line", () => {
    const hook = { text: "If you hang a rope over a branch, you have a crane.", formula: "invention-ladder" };
    expect(ladderProblems({ turns: turns(5), lines: lines("if you hang a rope over a branch  you have a CRANE"), hook })).toEqual([]);
    expect(ladderProblems({ turns: turns(5), lines: lines("If you hang a rope over a branch, you have a crane, but the branch snaps."), hook })).toEqual([]);
  });
  it("does not call ordinary words a call to action", () => {
    expect(ladderProblems({ turns: turns(5), lines: lines("A wedge is like and unlike a lever.", "Teeth follow for loops of force.", "Never subscribers-only.") })).toEqual([]);
  });
  it("passes a two-sentence hook split over two lines", () => {
    const hook = { text: "If you hang a rope, you have a crane. But the branch snaps.", formula: "invention-ladder" };
    expect(ladderProblems({ turns: turns(5), lines: lines("If you hang a rope, you have a crane.", "But the branch snaps."), hook })).toEqual([]);
  });
  it.each([
    ["a line that is not in the narration", (t: Turns) => { t.turns[4]!.line = "n99"; }],
    ["two turns on one line", (t: Turns) => { t.turns[1]!.line = t.turns[0]!.line; }],
    ["turns out of narration order", (t: Turns) => { t.turns.reverse(); }],
    ["a turn on the first line", (t: Turns) => { t.turns[0]!.line = "n1"; }],
  ])("fails TURNS.json with %s", (_, break_) => {
    const t = turns(5);
    break_(t);
    expect(ladderProblems({ turns: t, lines: lines("a") }).join(" ")).toContain("each turn's \"line\"");
  });
  it("passes with no hook given", () => {
    expect(ladderProblems({ turns: turns(4), lines: lines("anything") })).toEqual([]);
  });
});

describe("parseTurns", () => {
  it("accepts the shape and rejects bad JSON, an unknown shape, an empty fix and a missing payoff", () => {
    expect(parseTurns(JSON.stringify(turns(5)))).toMatchObject({ ok: true });
    expect(parseTurns("{nope")).toMatchObject({ ok: false });
    expect(parseTurns(JSON.stringify({ steps: [] }))).toMatchObject({ ok: false });
    expect(parseTurns(JSON.stringify({ turns: [{ line: "n2", problem: "p", fix: " " }], payoff: "x" }))).toMatchObject({ ok: false });
    expect(parseTurns(JSON.stringify({ turns: [turn(1)], payoff: "" }))).toMatchObject({ ok: false });
  });
});

describe("ladder prompts", () => {
  it("asks the writer for a felt loss and a sourced real event, never an invented one", () => {
    const t = ladderBlock("tech");
    expect(t).toContain("a loss they would feel");
    expect(t).toContain("never invent or stretch one");
    expect(t).toContain("one person and one place");
    expect(t).toContain("One dry, plain joke");
    expect(t).toContain("with no reliable source is left out");
    expect(ladderBlock("tech", true)).toContain("Leave out the real-event line, the joke and the surprising fact");
  });
  it("asks for word captions in a ladder film only", () => {
    expect(PROMPTS.build(false, "iso-infographic", "ladder")).toContain('id starting "word-" and pass: true');
    expect(PROMPTS.build(false, "iso-infographic", "explain")).not.toContain("word captions");
    expect(PROMPTS.build(false, "iso-infographic")).not.toContain("word captions");
  });
});

describe("teaser line 1", () => {
  it("line 1 is the teaser, line 2 the setup, and the short film has no separate setup line", () => {
    const full = ladderBlock("objects", false);
    expect(full).toContain("Line 1 is the hook");
    expect(full).toContain("Line 2 then sets up the simplest version");
    expect(full).toContain("Line 2 calls the simple version");
    expect(ladderBlock("objects", true)).toContain("no separate \"If you...\" setup line");
  });
});
