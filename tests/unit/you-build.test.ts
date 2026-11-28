import { describe, expect, it } from "vitest";
import { LEMO_DEFAULTS, openingMessage, parseLemoChoices, parseNewLemoForm } from "@/server/core/lemo";
import { parseYouBuildScript, unapprovedLine, YOU_BUILD_CAP_INR, YOU_BUILD_FILES } from "@/server/core/you-build";

const script = {
  lines: [{ id: "l01", text: "You must take a train to an island." }, { id: "l02", text: "First idea: dump rock." }],
  sources: [{ claim: "Opened 1914", confidence: "good", url: "https://example.org/a" }],
  invented: ["the rock road"],
};
const json = (over: object = {}) => JSON.stringify({ ...script, ...over });
const ticked = { ...LEMO_DEFAULTS, style: "whiteboard", voice: "v", videoType: "you_build" as const, length: "70" as const };

describe("the You build script file", () => {
  it("reads a good script", () => {
    expect(parseYouBuildScript(json())).toEqual(script);
    expect([YOU_BUILD_CAP_INR, YOU_BUILD_FILES.script, YOU_BUILD_FILES.still]).toEqual([500, "youbuild/script.json", "youbuild/still.png"]);
  });
  it("refuses broken or unsafe files", () => {
    const line = script.lines[0]!;
    for (const bad of ["{\"lines\":[", json({ lines: [line, line] }), json({ sources: [] }), json({ sources: [{ ...script.sources[0], url: "http://example.org" }] }), json({ sources: [{ ...script.sources[0], url: "javascript:alert(1)" }] }), json({ lines: Array.from({ length: 41 }, (_, i) => ({ id: `a${i}`, text: "x" })) })])
      expect(parseYouBuildScript(bad)).toBeNull();
  });
  it("names the first line that is not the approved one", () => {
    const parsed = parseYouBuildScript(json())!;
    expect(unapprovedLine(parsed, script.lines)).toBeNull();
    expect(unapprovedLine(parsed, [{ id: "l02", text: "  First idea:   dump rock. " }])).toBeNull();
    expect(unapprovedLine(parsed, [{ id: "l02", text: "First idea: dump sand." }])).toBe("l02");
    expect(unapprovedLine(parsed, [{ id: "l09", text: "First idea: dump rock." }])).toBe("l09");
  });
});

describe("the You build choice", () => {
  it("fixes shape, length and music, and normal cannot use length 70", () => {
    expect(parseLemoChoices(ticked)?.videoType).toBe("you_build");
    for (const bad of [{ ...ticked, shape: "wide" }, { ...ticked, length: "90" }, { ...ticked, music: "app" }, { ...ticked, videoType: "normal" }, { ...ticked, videoType: "cartoon" }]) expect(parseLemoChoices(bad)).toBeNull();
    expect(LEMO_DEFAULTS.videoType).toBe("normal");
  });
  it("takes the fixed settings whatever the form sent, and a form without the list is normal", () => {
    const form = (over: Record<string, string>) => new Map(Object.entries({ topic: "the Pamban sea bridge", voice: "v", style: "whiteboard", shape: "wide", language: "en", voiceProvider: "voicestudio", music: "app", model: "claude-sonnet-5-5", effort: "medium", length: "180", ...over }));
    const r = parseNewLemoForm(form({ videoType: "you_build" }));
    expect(r.ok && r.value.choices).toMatchObject({ videoType: "you_build", shape: "tall", length: "70", music: "lemo" });
    const n = parseNewLemoForm(form({}));
    expect(n.ok && n.value.choices).toMatchObject({ videoType: "normal", shape: "wide", length: "180", music: "app" });
  });
});

describe("the You build opening message", () => {
  const message = (topic: string, language: "en" | "ta" = "en", notes: string | null = null) => openingMessage({ topic, notes, styleName: "Whiteboard Explainer", choices: { ...ticked, language } });
  it("asks for a You build film with both stops and no library style", () => {
    const m = message("the Pamban sea bridge");
    expect(m.split("\n")[0]).toBe("/lemo-opuscar Make a film about: You build the Pamban sea bridge");
    for (const part of ["Size: 1080x1920. Language: English. About 70 seconds.", "About 180 words.", "STOP 1: save youbuild/script.json", "STOP 2:", "youbuild/still.png", "./lemo-voice lines.json out_dir", "run ./lemo-voice in the background", "Deliver the final film as out/final.mp4."]) expect(m).toContain(part);
    expect(m).not.toContain("Whiteboard");
  });
  it("does not double the opening words, keeps notes, and writes Tamil by length", () => {
    expect(message("You build a dam").split("\n")[0]).toBe("/lemo-opuscar Make a film about: You build a dam");
    const ta = message("a dam", "ta", "for kids");
    expect(ta).toContain("Notes: for kids");
    expect(ta).toContain("Write in Tamil, about 70 seconds when spoken.");
    expect(ta).toContain("./fonts/");
    expect(ta).not.toContain("180 words");
  });
});
