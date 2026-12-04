import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FILM_STYLES, filmStyle, parseFilmRequest } from "@/server/core/film-form";
import { seedsFor } from "@/server/mango/seeds";
import { briefText, isBlender, PROMPTS, type FilmBrief } from "@/server/mango/prompts";

// What the AI reads for a 3D film, and that the web page films read exactly what they read before.

const brief = { topic: "T", size: "1080x1920" as const, seconds: [60, 90] as [number, number], lang: "en" as const, notes: "n", slowerPct: 10 as const };
const before = JSON.parse(readFileSync("tests/fixtures/mango-prompts-web.json", "utf8")) as Record<string, string>;
const three = () => [PROMPTS.treatment("blender-3d"), PROMPTS.look("blender-3d"), PROMPTS.build(false, "blender-3d"), PROMPTS.build(true, "blender-3d"), PROMPTS.here("blender-3d"), briefText({ ...brief, style: "blender-3d" } as FilmBrief)];

describe("the 3D style", () => {
  it("is on the New video form, tall only", () => {
    const asked = { ...brief, slowerPct: undefined, style: "blender-3d", channelId: null, requestId: crypto.randomUUID() };
    expect(FILM_STYLES.map((s) => s.id).slice(0, 3)).toEqual(["iso-infographic", "whiteboard", "blender-3d"]);
    expect(parseFilmRequest(asked)).toMatchObject({ ok: true });
    expect(parseFilmRequest({ ...asked, size: "1920x1080" })).toEqual({ ok: false, message: "A 3D film is tall only." });
    expect(filmStyle("blender-3d")?.label).toBe("3D Cartoon World (Blender)");
    expect(filmStyle("nope")).toBeUndefined();
    expect([isBlender("blender-3d"), isBlender("whiteboard"), isBlender(undefined)]).toEqual([true, false, false]);
  });
  it("takes a 720p tall film, built as for 1080p", () => {
    const small = { ...brief, slowerPct: undefined, style: "blender-3d", size: "720x1280", channelId: null, requestId: crypto.randomUUID() };
    expect(parseFilmRequest(small)).toMatchObject({ ok: true });
    expect(parseFilmRequest({ ...small, size: "1280x720" })).toEqual({ ok: false, message: "A 3D film is tall only." });
    const text = briefText({ ...brief, style: "blender-3d", size: "720x1280" } as FilmBrief);
    expect(text).toMatch(/exactly as for 1080x1920/);
    expect(text).not.toMatch(/--size|two thirds/);
  });
  it("changes no word of what the web page films are asked", () => {
    const now: Record<string, string> = { fix: PROMPTS.fix(), resume: PROMPTS.resume("task") };
    for (const style of ["iso-infographic", "whiteboard"] as const) {
      now[`brief ${style}`] = briefText({ ...brief, style });
      now[`look ${style}`] = PROMPTS.look(style);
      now[`build ${style}`] = PROMPTS.build(false, style);
      now[`build reviewed ${style}`] = PROMPTS.build(true, style);
      now[`treatment ${style}`] = PROMPTS.treatment(style);
    }
    expect(now).toEqual(before);
  });
  it("is asked for a film.py, with no word about web pages or fonts", () => {
    for (const p of three()) expect(p).not.toMatch(/index\.html|window\.|fetch_font\(|three\.module|core\/lib\.js/);
    const build = PROMPTS.build(false, "blender-3d");
    for (const need of ["film/film.py", "ref/skills/INDEX.md", "ref/world/catalog.json", "film/TIMING.md", "3 style frames", "film/mix.py", "input/durations.json"]) expect(build).toContain(need);
    expect(PROMPTS.here("blender-3d")).toContain("Blender");
  });
  // The app makes the word captions and the subtitle cues from LINES.
  // One film read the whole kit (about 90,000 characters) and carried it through every later turn.
  it("is not asked to read the kit's code or the skills the app makes pointless", () => {
    for (const p of [PROMPTS.look("blender-3d"), PROMPTS.build(false, "blender-3d")]) {
      expect(p).toContain("Never read a file of ref/kit whole");
      expect(p).not.toContain("five skill files");
    }
    const always = readFileSync("engine-kit/blender/skills/INDEX.md", "utf8").split("Open only when")[0]!;
    expect([...always.matchAll(/^- ([a-z-]+)\.md:/gm)].map((m) => m[1])).toEqual(["core", "animation", "asset-qa"]);
  });
  // Both the plan and the test pictures of one film had to be sent back: these are the owner's notes, asked up front.
  it("is asked to check its script and its pictures before the owner sees them", () => {
    for (const p of [PROMPTS.look("blender-3d"), PROMPTS.build(false, "blender-3d")]) expect(p).toContain("Before the owner sees it");
    expect(PROMPTS.treatment("blender-3d", { shape: "ladder", niche: "objects" })).toContain("check the narration once");
  });
  it("is told to give LINES and never to write captions or cues.json", () => {
    expect(PROMPTS.here("blender-3d")).toMatch(/LINES/);
    expect(PROMPTS.here("blender-3d")).toMatch(/film\/cues\.json[^\n]*never write|never write[^\n]*film\/cues\.json/);
    expect(PROMPTS.build(false, "blender-3d")).not.toMatch(/write film\/mix\.py, film\/cues\.json/i);
  });
  it("names the places and people at the treatment step", () => {
    const t = PROMPTS.treatment("blender-3d");
    for (const n of ["street", "home", "village", "beach", "city", "grandmother", "drill-lorry"]) expect(t).toContain(n);
  });
  it("gets the catalogue and its sheets in a drawing run, and not at the treatment", async () => {
    const scratch = mkdtempSync(path.join(tmpdir(), "seeds-"));
    const draw = await seedsFor("film", path.join(scratch, "a"), "blender-3d");
    const world = draw.refDirs!.find((r) => r.to === "world")!.from;
    expect(existsSync(path.join(world, "catalog.json"))).toBe(true);
    expect(readdirSync(path.join(world, "sheets"))).toContain("places.jpg");
    expect(existsSync(path.join(world, "models"))).toBe(false);
    const first = await seedsFor("treatment", path.join(scratch, "b"), "blender-3d");
    expect(first.refDirs!.map((r) => r.to)).not.toContain("world");
    rmSync(scratch, { recursive: true, force: true });
  });
  it("copies 13 skills from one pinned commit, with the licence and an index that names each", () => {
    const dir = "engine-kit/blender/skills";
    const names = readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "INDEX.md").map((f) => f.slice(0, -3)).sort();
    expect(names).toEqual(["animation", "asset-qa", "core", "geometry-nodes", "hardsurface-modeling", "lighting-lookdev", "pbr-materials", "rendering", "scene-setup", "stylized-npr", "texturing", "time-of-day", "weather-fx"]);
    expect(readFileSync(`${dir}/PINNED`, "utf8")).toMatch(/^[0-9a-f]{40}\n/);
    expect(readFileSync(`${dir}/LICENSE`, "utf8")).toMatch(/MIT/);
    const index = readFileSync(`${dir}/INDEX.md`, "utf8");
    for (const n of names) expect(index).toContain(`- ${n}.md:`);
    expect(index).toContain("Scripts, MCP and live Blender named in these files are not available here.");
  });
  it("has a guide with the section numbers the directing guide points at, and the film contract", () => {
    const guide = readFileSync("engine-kit/blender/guides/TECHNIQUE.md", "utf8");
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) expect(guide).toMatch(new RegExp(`^## ${n}\\. `, "m"));
    for (const need of ["DUR", "EV", "TEXTS", "def build(kit)", "def update(t, kit)", "kit.caption", "kit.label", "No Blender text", "seeded"]) expect(guide).toContain(need);
    for (const f of ["style/STYLE.md", "style/DEMO.md", "style/poster.jpg"]) expect(existsSync(`engine-kit/blender/${f}`), f).toBe(true);
  });
  it("names no example topic outside the demo: example words have leaked into films before", () => {
    for (const text of [readFileSync("engine-kit/blender/guides/TECHNIQUE.md", "utf8"), readFileSync("engine-kit/blender/style/STYLE.md", "utf8"), readFileSync("engine-kit/blender/style/DEMO.md", "utf8"), ...three()]) {
      expect(text).not.toMatch(/microwave|magnetron|swimming pool|\bpool\b|flood|blocked drain/i);
    }
  });
});
