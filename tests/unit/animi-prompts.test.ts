import { describe, expect, it } from "vitest";
import { animiJobSchema } from "@/server/animi/jobs";
import { ANIMI_PROMPTS, HERE_ANIMI } from "@/server/animi/prompts";
import { newFilmState, runFilm, type AiRequest, type FilmDeps } from "@/server/mango/steps";
import type { FilmBrief } from "@/server/mango/prompts";

// A stop-motion film is asked in its own words; the research and the script are asked as for every film.
const brief = { topic: "How a pressure cooker works", size: "1080x1920", seconds: [30, 60], lang: "en", style: "clay" } as unknown as FilmBrief;

describe("stop-motion prompts", () => {
  it("name only tools that exist, and every fixed animi tool", () => {
    const tools = animiJobSchema.options.map((o) => o.shape.tool.value);
    for (const t of tools) expect(HERE_ANIMI).toContain(t);
    for (const t of ["make_picture", "look", "voice_lines", "sound_check"]) expect(HERE_ANIMI).toContain(t);
  });
  it("the treatment keeps the full research and script asks, with the toolkit's own guide", () => {
    const t = ANIMI_PROMPTS.treatment(undefined, brief);
    expect(t).toContain(HERE_ANIMI);
    expect(t).toContain("ref/guides/directing.md");
    expect(t).toContain("Write film/FACTS.md");
    expect(t).toContain("film/lines.json");
    expect(t).not.toMatch(/DIRECTOR\.md|style\/demo|still\(times\)/);
  });
  it("the build asks for the plan, the paid pictures with a check each, the render once, and no credit of its own", () => {
    const b = ANIMI_PROMPTS.build();
    for (const w of ["production-log.md", "animi init", "make_picture", "animi check", "animi slice", "film/mix.py", "animi render once", "Never write a credit"]) expect(b).toContain(w);
    expect(b).not.toMatch(/sound\.py (vo|build)\b(?! and)/);
  });
  it("says nothing of the upstream name", () => {
    for (const t of [HERE_ANIMI, ANIMI_PROMPTS.build(), ANIMI_PROMPTS.fix(), ANIMI_PROMPTS.reread]) expect(t).not.toMatch(/lemo(?!n)/i);
  });
});

describe("a stop-motion film's steps", () => {
  it("uses its own words and never stops for sample frames", async () => {
    const runs: AiRequest[] = [];
    const files: Record<string, string> = { "film/FACTS.md": "- f", "film/TREATMENT.md": "# T", "film/lines.json": '[{"id":"n01","text":"Hi."}]' };
    const deps: FilmDeps = {
      ai: async (r) => { runs.push(r); return { ok: true, usd: 0, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsdEquiv: 0 }, turns: 1 }; },
      readWork: async (rel) => files[rel] ?? null,
      voice: async () => ({ durations: { n01: 2 }, words: { n01: [] }, warnings: [], spentMicroUsd: 0 }),
      frames: async () => { throw new Error("no frames for a stop-motion film"); },
      render: async () => ({ finalPath: "final.mp4", failures: [] }),
      save: async () => undefined, now: () => 0, newId: () => "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91",
    };
    const s = newFilmState(brief, { reviewFrames: true });
    await runFilm(deps, s);
    expect(runs[0]!.prompt).toContain("stop-motion film");
    expect(await runFilm(deps, s, { approve: true })).toMatchObject({ status: "done" });
    expect(runs.map((r) => r.step)).toEqual(["treatment", "build"]);
    expect(runs[1]!.prompt).toContain("animi render once");
  });
});
