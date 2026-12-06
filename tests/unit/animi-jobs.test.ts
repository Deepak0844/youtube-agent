import { describe, expect, it } from "vitest";
import { animiArgs, animiJobSchema, animiTimeoutMs, isAnimiStyle, type AnimiJob } from "@/server/animi/jobs";
import { renderJobSchema, renderPlan, imageFor, type RenderJob } from "@/server/render/render-job";

const CONFIG = { timeoutS: 7200, cpus: 2, memoryMb: 3000, pids: 512 };
const HOST = { cpus: 4, memoryMb: 8192 };
const at = { host: HOST, imageRef: "sha256:" + "a".repeat(64), inDir: "/data/in", outDir: "/data/out" };
const job = (animi: unknown): unknown => ({ kind: "mango-animi", animi, name: "ytstudio-render-run1-abcd1234", inDir: "videos/v1/in", outDir: "videos/v1/out", config: CONFIG });

describe("stop-motion jobs", () => {
  const good: AnimiJob[] = [
    { tool: "styles" },
    { tool: "init", style: "clay", dur: 20, size: "landscape", name: "pancake", lang: "en" },
    { tool: "prompt", style: "felt", kind: "sheet8", slots: "sheet_toss", size: "portrait" },
    { tool: "lint" }, { tool: "board" }, { tool: "still", pictures: [0, 60, 120] }, { tool: "render" },
  ];
  it("accepts each fixed tool", () => {
    for (const j of good) expect(animiJobSchema.safeParse(j).success, j.tool).toBe(true);
  });
  it("refuses anything outside the list: another tool, extra fields, unsafe names, odd numbers", () => {
    const bad: unknown[] = [
      { tool: "shell", cmd: "id" }, { tool: "lint", extra: 1 }, { tool: "styles", args: ["--x"] },
      { tool: "init", style: "clay", dur: 20, size: "landscape", name: "../x", lang: "en" },
      { tool: "init", style: "neon", dur: 20, size: "landscape", name: "x", lang: "en" },
      { tool: "init", style: "clay", dur: 13, size: "landscape", name: "x", lang: "en" },
      { tool: "init", style: "clay", dur: 121, size: "landscape", name: "x", lang: "en" },
      { tool: "init", style: "clay", dur: 20, size: "wide", name: "x", lang: "en" },
      { tool: "init", style: "clay", dur: 20, size: "landscape", name: "x", lang: "fr" },
      { tool: "prompt", style: "clay", kind: "movie", slots: "a", size: "square" },
      { tool: "prompt", style: "clay", kind: "bg", slots: "a/b", size: "square" },
      { tool: "prompt", style: "clay", kind: "bg", slots: "a b", size: "square" },
      { tool: "prompt", style: "clay", kind: "bg", slots: "-o", size: "square" },
      { tool: "still", pictures: [] }, { tool: "still", pictures: [-1] }, { tool: "still", pictures: [1.5] }, { tool: "still", pictures: new Array(13).fill(1) },
      { tool: "still", pictures: ["1; rm -rf /"] },
    ];
    for (const j of bad) expect(animiJobSchema.safeParse(j).success, JSON.stringify(j)).toBe(false);
  });
  it("gives the container one argument per value", () => {
    expect(animiArgs(good[1]!)).toEqual(["init", "clay", "20", "landscape", "pancake", "en"]);
    expect(animiArgs(good[2]!)).toEqual(["prompt", "felt", "sheet8", "sheet_toss", "portrait"]);
    expect(animiArgs(good[5]!)).toEqual(["still", "0", "60", "120"]);
    expect(animiArgs({ tool: "render" })).toEqual(["render"]);
  });
  it("lets the whole film take longest", () => {
    expect(animiTimeoutMs({ tool: "render" })).toBeGreaterThan(animiTimeoutMs({ tool: "board" }));
    expect(animiTimeoutMs({ tool: "lint" })).toBeLessThan(animiTimeoutMs({ tool: "board" }));
  });
  it("knows the eight styles", () => {
    for (const s of ["clay", "papercraft", "tin", "felt", "cardboard", "wood", "crochet", "fabric"]) expect(isAnimiStyle(s)).toBe(true);
    expect(isAnimiStyle("whiteboard")).toBe(false);
    expect(isAnimiStyle(undefined)).toBe(false);
  });
});

describe("the stop-motion render job", () => {
  it("is valid only with its tool settings, and no other kind may carry them", () => {
    expect(renderJobSchema.safeParse(job({ tool: "lint" })).success).toBe(true);
    expect(renderJobSchema.safeParse({ ...(job({ tool: "lint" }) as object), animi: undefined }).success).toBe(false);
    expect(renderJobSchema.safeParse({ ...(job({ tool: "lint" }) as object), kind: "mango-sound", sound: { fps: 30, grain: 0 } }).success).toBe(false);
    expect(renderJobSchema.safeParse(job({ tool: "shell" })).success).toBe(false);
  });
  it("runs the fixed script in the sound image with every lock, and the plan's time limit follows the tool", () => {
    const parsed = renderJobSchema.parse(job({ tool: "still", pictures: [3] }));
    const rest: Record<string, unknown> = { ...parsed };
    delete rest.inDir;
    delete rest.outDir;
    const p = renderPlan(rest as Omit<RenderJob, "inDir" | "outDir">, at);
    expect(p.args.slice(-3)).toEqual(["/opt/animi/run.sh", "still", "3"]);
    expect(p.args[p.args.indexOf("--entrypoint") + 1]).toBe("sh");
    expect(p.args).toContain("--read-only");
    expect(p.args).toContain("none"); // --network none
    expect(p.timeoutMs).toBe(10 * 60_000);
    const whole = renderPlan({ ...rest, animi: { tool: "render" } } as Omit<RenderJob, "inDir" | "outDir">, at);
    expect(whole.timeoutMs).toBe(40 * 60_000);
  });
  it("uses the sound image, never a name the job gives", () => {
    expect(imageFor("mango-animi", { MANGO_SOUND_IMAGE: "snd:1", MANGO_RENDER_IMAGE: "rnd:1" })).toBe(imageFor("mango-sound", { MANGO_SOUND_IMAGE: "snd:1", MANGO_RENDER_IMAGE: "rnd:1" }));
  });
});
