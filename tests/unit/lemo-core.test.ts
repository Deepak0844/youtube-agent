import { describe, expect, it } from "vitest";
import { LEMO_DEFAULTS, openingMessage, parseLemoChoices, parseLemoStyles } from "@/server/core/lemo";

const base = { ...LEMO_DEFAULTS, style: "whiteboard", voice: "Demo Voice" };

describe("openingMessage", () => {
  it("is the short chat brief and nothing else (English, tall, lemo music)", () => {
    expect(openingMessage({ topic: "How a fridge works", notes: null, styleName: "Whiteboard Explainer", choices: base })).toBe(
      [
        "/lemo-opuscar Make a film about: How a fridge works",
        "Style: Whiteboard Explainer (whiteboard). Size: 1080x1920. Language: English. At most 3 minutes.",
        "For narration use ./lemo-voice instead of Kokoro: ./lemo-voice lines.json out_dir (same lines.json, same outputs as core/tts/tts.py).",
        "Deliver the final film as out/final.mp4.",
      ].join("\n"),
    );
  });
  it("adds notes, the Tamil line and the no-music line only when they apply", () => {
    const m = openingMessage({ topic: "T", notes: "N", styleName: "Whiteboard Explainer", choices: { ...base, shape: "wide", language: "ta", music: "app" } });
    expect(m.split("\n")).toEqual([
      "/lemo-opuscar Make a film about: T",
      "Notes: N",
      "Style: Whiteboard Explainer (whiteboard). Size: 1920x1080. Language: Tamil. At most 3 minutes.",
      "For narration use ./lemo-voice instead of Kokoro: ./lemo-voice lines.json out_dir (same lines.json, same outputs as core/tts/tts.py).",
      "Tamil fonts are in ./fonts/ (Noto Sans Tamil). Check the voice with asr_check.py --lang ta.",
      "Make no music; the app adds music later.",
      "Deliver the final film as out/final.mp4.",
    ]);
  });
});

describe("lemo choices", () => {
  it("defaults to Sonnet, medium, tall, English, lemo music", () => {
    expect(LEMO_DEFAULTS).toMatchObject({ model: "claude-sonnet-5-5", effort: "medium", shape: "tall", language: "en", music: "lemo" });
  });
  it("refuses unknown values and an unsafe style name", () => {
    expect(parseLemoChoices(base)?.style).toBe("whiteboard");
    for (const bad of [{ model: "claude-x" }, { effort: "max" }, { shape: "square" }, { language: "hi" }, { voiceProvider: "edge" }, { music: "none" }, { style: "../x" }, { voice: "" }]) expect(parseLemoChoices({ ...base, ...bad })).toBeNull();
  });
});

describe("parseLemoStyles", () => {
  it("lists styles by category and leaves out the image-generator ones and broken files", () => {
    const got = parseLemoStyles([
      { slug: "whiteboard", en: "Whiteboard Explainer", category_en: "Sketch & Board" },
      { slug: "manga-panels", en: "Manga Panels", category_en: "Cartoons" },
      { slug: "comic-history", en: "Comic History Cartoon", category_en: "Cartoons" },
      { slug: "text-flash-cuts", en: "Text Flash Cuts", category_en: "Graphic & Type" },
      { en: "No slug" },
      null,
      { slug: "blueprint", en: "Blueprint", category_en: "Line Diagrams" },
    ]);
    expect(got).toEqual([
      { slug: "blueprint", name: "Blueprint", category: "Line Diagrams" },
      { slug: "whiteboard", name: "Whiteboard Explainer", category: "Sketch & Board" },
    ]);
  });
});
