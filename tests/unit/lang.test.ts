import { describe, expect, it } from "vitest";
import { LANGS, SHORT_TARGET_WORDS, SPOKEN_ENGLISH, SPOKEN_TAMIL, draftInstruction, spokenRule, speakingRate, wordCount, wordRange } from "@/server/core/lang";

describe("lang", () => {
  it("all_six_languages_are_defined", () => {
    expect([...LANGS]).toEqual(["en", "hi", "ta", "te", "ml", "kn"]);
    for (const l of LANGS) expect(wordRange(l).min).toBeLessThan(wordRange(l).max);
  });
  it("english range is 60-150", () => expect(wordRange("en")).toEqual({ min: 60, max: 150 }));
  it("indic_words_are_counted_by_whitespace_not_by_regex", () => {
    expect(wordCount("नमस्ते दुनिया कैसे हैं")).toBe(4);
    expect(wordCount("வணக்கம் உலகம்  எப்படி")).toBe(3);
    expect(wordCount("నమస్కారం ప్రపంచం")).toBe(2);
    expect(wordCount("നമസ്കാരം ലോകം\nസുഖമാണോ")).toBe(3);
    expect(wordCount("ನಮಸ್ಕಾರ ಜಗತ್ತು")).toBe(2);
    expect(wordCount("  ")).toBe(0);
  });
  it("word_ranges_scale_with_speaking_rate", () => {
    const slow = wordRange("en", 1.35);
    expect(slow).toEqual({ min: 30, max: 75 });
    expect(wordRange("ml").max).toBeLessThan(wordRange("en").max);
    expect(() => wordRange("en", 0)).toThrow();
  });
  it("prompt_and_draft_check_follow_the_language", () => {
    expect(draftInstruction("en")).toContain("contractions");
    expect(draftInstruction("ta")).not.toContain("contractions");
    expect(draftInstruction("hi")).toContain("Hindi");
    expect(draftInstruction("hi")).toContain("Devanagari");
    expect(draftInstruction("kn")).toContain("Kannada");
    expect(draftInstruction("kn")).toContain(`${wordRange("kn").min}-${wordRange("kn").max}`);
  });
  it("short_target_is_about_45_seconds_and_scales_by_language_pace", () => {
    expect(SHORT_TARGET_WORDS).toBe(120);
    const aim = Math.round((SHORT_TARGET_WORDS * speakingRate("hi")) / speakingRate("en"));
    expect(draftInstruction("hi")).toContain(`about ${aim} spoken words`);
    expect(SHORT_TARGET_WORDS).toBeGreaterThanOrEqual(wordRange("en").min);
    expect(SHORT_TARGET_WORDS).toBeLessThanOrEqual(wordRange("en").max);
  });
});

describe("spokenRule", () => {
  it("asks for American English, and only for English", () => {
    expect(SPOKEN_ENGLISH).toContain("American English");
    expect(SPOKEN_ENGLISH).toContain("US units");
    expect(SPOKEN_TAMIL).not.toContain("American");
  });
  it("gives each film language its spoken-style rule and nothing for the others", () => {
    expect(spokenRule("ta")).toBe(SPOKEN_TAMIL);
    expect(spokenRule("en")).toBe(SPOKEN_ENGLISH);
    expect(spokenRule("hi")).toBe("");
  });
  it("is what draftInstruction adds for Tamil", () => {
    expect(draftInstruction("ta")).toContain(SPOKEN_TAMIL);
  });
});
