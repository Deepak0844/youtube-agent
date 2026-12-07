import { describe, expect, it } from "vitest";
import { parseFilmForm, parseFilmRequest } from "@/server/core/film-form";
import { autoVoice, parseVoiceProfiles, VOICE_NAME_MAX, VOICE_PROFILES_MAX, voiceFits } from "@/server/core/voice-profiles";

const asked = { topic: "How a lock works", size: "1080x1920", seconds: [60, 90], lang: "en", channelId: null, requestId: "0198f2a0-0000-7000-8000-000000000001" };

describe("parseVoiceProfiles", () => {
  it("reads names and languages, defaults a missing language to Auto, drops demos, duplicates, empty and over-long names", () => {
    const out = parseVoiceProfiles([
      { id: "1", name: "Pallavi", language: "Auto" }, { id: "2", name: "Kathija", language: "Tamil" }, { id: "3", name: "Pallavi", language: "Tamil" },
      { name: "Demo voice", language: "Auto", is_demo: 1 }, { name: "  ", language: "Auto" }, { name: "x".repeat(VOICE_NAME_MAX + 1) }, { name: "NoLang" }, null, 5,
    ]);
    expect(out).toEqual([{ name: "Pallavi", language: "Auto" }, { name: "Kathija", language: "Tamil" }, { name: "NoLang", language: "Auto" }]);
  });
  it("strips control characters and angle brackets from the text and gives [] for anything that is not a list", () => {
    expect(parseVoiceProfiles([{ name: "A<b>x\u0000", language: "Ta<mil" }])).toEqual([{ name: "Abx", language: "Tamil" }]);
    for (const x of [null, undefined, {}, "x", 5]) expect(parseVoiceProfiles(x)).toEqual([]);
  });
  it("caps the list", () => {
    expect(parseVoiceProfiles(Array.from({ length: 80 }, (_, i) => ({ name: `V${i}`, language: "Auto" })))).toHaveLength(VOICE_PROFILES_MAX);
  });
});

describe("voiceFits", () => {
  it("an Auto profile reads any language, others only their own", () => {
    expect(voiceFits("Auto", "en")).toBe(true);
    expect(voiceFits("auto", "ta")).toBe(true);
    expect(voiceFits("", "en")).toBe(true);
    expect(voiceFits("Tamil", "ta")).toBe(true);
    expect(voiceFits("Tamil", "en")).toBe(false);
    expect(voiceFits("English", "en")).toBe(true);
    expect(voiceFits("English", "ta")).toBe(false);
  });
});

describe("the voice in the film form", () => {
  it("is accepted, trimmed and optional, and a too-long name is refused", () => {
    expect(parseFilmRequest({ ...asked, voice: "  Pallavi " })).toMatchObject({ ok: true, value: { voice: "Pallavi" } });
    expect(parseFilmRequest(asked)).toEqual({ ok: true, value: { ...asked, seconds: [60, 90] } });
    expect(parseFilmRequest({ ...asked, voice: "x".repeat(VOICE_NAME_MAX + 1) })).toMatchObject({ ok: false });
  });
  it("is read from the form field named voice, and an empty one means the default", () => {
    const f = (voice: string) => { const d = new FormData(); for (const [k, v] of Object.entries({ topic: "T", size: "1080x1920", length: "60-90", lang: "en", requestId: asked.requestId, voice })) d.set(k, v); return d; };
    expect(parseFilmForm(f("Kathija"))).toMatchObject({ ok: true, value: { voice: "Kathija" } });
    const none = parseFilmForm(f(""));
    expect(none.ok && none.value.voice).toBeUndefined();
    expect(none.ok).toBe(true);
  });
});

describe("autoVoice", () => {
  const profiles = [{ name: "Arjun", language: "English" }, { name: "Mahesh", language: "Tamil" }];
  it("picks a profile of the language only when the default voice cannot read it", () => {
    expect(autoVoice({ defaultName: "Arjun", profiles }, "ta")).toBe("Mahesh");
    expect(autoVoice({ defaultName: "Arjun", profiles }, "en")).toBe("");
    expect(autoVoice({ defaultName: "Arjun", profiles: profiles.slice(0, 1) }, "ta")).toBe("");
    expect(autoVoice({ defaultName: null, profiles: [] }, "ta")).toBe("");
  });
});
