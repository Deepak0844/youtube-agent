import { describe, expect, it } from "vitest";
import { wordCaptions } from "@/server/mango/word-captions";

// The short captions of a 3D film: the script's own words, at the times the voice check heard them.

type Heard = Array<{ word: string; startS: number; endS: number }>;
/** Each word heard for half a second, one after another. */
const heard = (text: string): Heard => text.split(" ").map((word, i) => ({ word, startS: i * 0.5, endS: i * 0.5 + 0.5 }));
const one = (text: string, said: Heard = heard(text), seconds = said.length * 0.5 || 2, at = 0) =>
  wordCaptions({ lines: [{ id: "n01", text }], starts: { n01: at }, words: { n01: said }, durations: { n01: seconds } });
const texts = (c: Array<{ text: string }>) => c.map((x) => x.text);

describe("word captions", () => {
  it("groups one to three words and stops at a comma", () => {
    expect(texts(one("Dig deep, then stop."))).toEqual(["Dig deep,", "then stop."]);
    expect(texts(one("one two six ten far"))).toEqual(["one two six", "ten far"]);
    expect(texts(one('He said "go." Now'))).toEqual(['He said "go."', "Now"]);
  });
  it("keeps an English group within 16 characters and a Tamil group within 14 letters", () => {
    expect(texts(one("underground water rises"))).toEqual(["underground", "water rises"]);
    // Nine letters and four letters, with the space: 14. A fifth letter does not fit.
    expect(texts(one("ஆழ்துளைக்கிணறு தண்ணீர்"))).toEqual(["ஆழ்துளைக்கிணறு தண்ணீர்"]);
  });
  it("shows the script's spelling when the voice check heard another word", () => {
    const c = one("ஏன் ஒலிக்கிறது?", [{ word: "ஏன்", startS: 0.1, endS: 0.4 }, { word: "ஒளிக்கிறது?", startS: 0.5, endS: 1.2 }], 1.5);
    expect(texts(c).join(" ")).toBe("ஏன் ஒலிக்கிறது?");
    expect(c[0]!.t0).toBe(0.1);
  });
  it("keeps a long Tamil word whole and alone", () => {
    const long = "பயன்படுத்திக்கொண்டிருக்கிறார்கள்";
    expect(texts(one(`அவர்கள் ${long} இன்று`))).toEqual(["அவர்கள்", long, "இன்று"]);
  });
  it("spreads the words evenly when nothing was heard", () => {
    const c = one("alpha bravo charlie delta echo foxtrot", [], 6);
    expect(c.map((x) => x.t0)).toEqual([0, 2, 4]);
    expect(texts(c)).toEqual(["alpha bravo", "charlie delta", "echo foxtrot"]);
  });
  it("ends a group 0.4 s after its last word when nothing follows sooner", () => {
    const c = one("Stop. Go.", [{ word: "Stop.", startS: 0, endS: 0.5 }, { word: "Go.", startS: 3, endS: 3.5 }], 4);
    expect(c.map((x) => [x.t0, x.t1])).toEqual([[0, 0.9], [3, 3.9]]);
  });
  it("adds each line's start time, and groups never overlap", () => {
    const c = wordCaptions({
      lines: [{ id: "n01", text: "Dig deep now." }, { id: "n02", text: "Then stop." }],
      starts: { n01: 1.25, n02: 2.5 },
      words: { n01: heard("Dig deep now."), n02: heard("Then stop.") },
      durations: { n01: 1.5, n02: 1 },
    });
    expect(c).toEqual([
      { id: "w-0001", text: "Dig deep now.", t0: 1.25, t1: 2.5 },
      { id: "w-0002", text: "Then stop.", t0: 2.5, t1: 3.9 },
    ]);
  });
  it("keeps every group visible for a moment when two words were heard at the same time", () => {
    const c = one("Stop. Go.", [{ word: "Stop.", startS: 1, endS: 1 }, { word: "Go.", startS: 1, endS: 1.5 }], 2);
    expect(c[0]!.t1).toBeGreaterThan(c[0]!.t0);
    expect(c[1]!.t0).toBeGreaterThanOrEqual(c[0]!.t1);
  });
  it("leaves out a lone dash", () => {
    expect(texts(one("Water — finally", heard("Water finally")))).toEqual(["Water finally"]);
  });
});

describe("one word at a time", () => {
  const input = { lines: [{ id: "a", text: "the lift stops here." }], starts: { a: 1 }, words: {}, durations: { a: 2 } };

  it("gives one word per caption when asked", () => {
    expect(wordCaptions({ ...input, most: 1 }).map((c) => c.text)).toEqual(["the", "lift", "stops", "here."]);
  });

  it("is unchanged when not asked", () => {
    expect(wordCaptions(input)).toEqual(wordCaptions({ ...input, most: 3 }));
    expect(wordCaptions(input).length).toBeLessThan(4);
  });
});
