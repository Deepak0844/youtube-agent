import { describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import type { Scan } from "@/server/core/qa-findings";
import { mangoBlocking } from "@/worker/stages/qa";

// The final Check's blocking rules, asked of a film before the AI's fix round. Warnings are not asked for.
const qa = buildEngineConfig(new Map()).qa;
const probed = { width: 1080, height: 1920, durationS: 45, hasAudio: true, meanDb: -18, peakDb: -1.5, loopDiff: 40 };
const scan: Scan = { facts: { durationS: 45, sizeBytes: 1000, video: { codec: "h264", width: 1080, height: 1920, fps: 24 }, audioCodec: "aac" }, blackRuns: [], freezeRuns: [{ start: 1, end: 9, duration: 8 }], lufs: -14, truePeakDb: -1.4, meanDb: -18, narrationS: null };
const ask = (p = probed, s = scan, format: "short" | "long" = "short") => mangoBlocking("/x/final.mp4", { signal: new AbortController().signal, storageRoot: "/x", attemptDir: "/x/a" }, qa, format, async () => p, async () => s);

describe("mangoBlocking", () => {
  it("says nothing for a good film, even with a warning (loop seam)", async () => {
    expect(await ask(probed, { ...scan, freezeRuns: [] })).toEqual([]);
  });
  it("sends a frozen picture to the fix round, warning though it is", async () => {
    expect(await ask()).toEqual(["Picture frozen from 1.0s for 8.0s. Give it small motion that fits the narration, unless the treatment plans this hold."]);
  });
  it("names what would block it: too long, too loud a peak, a black first frame", async () => {
    const out = await ask({ ...probed, durationS: 183, peakDb: 0 }, { ...scan, facts: { ...scan.facts, durationS: 183 }, blackRuns: [{ start: 0, end: 1, duration: 1 }] });
    expect(out.join(" | ")).toMatch(/length is 183/);
    expect(out.join(" | ")).toMatch(/peak 0 dB/);
    expect(out.join(" | ")).toMatch(/first frame is black/);
  });
  it("expects a wide film for a long video", async () => {
    expect((await ask(probed, scan, "long")).join(" ")).toMatch(/size is 1080x1920, expected 1920x1080/);
  });
  it.each([["720x1280", "short", 720, 1280], ["1280x720", "long", 1280, 720]] as const)("expects a %s film at its own size", async (size, format, width, height) => {
    const small = { ...scan, freezeRuns: [], facts: { ...scan.facts, video: { ...scan.facts.video!, width, height } } };
    const at = (p: typeof probed) => mangoBlocking("/x/final.mp4", { signal: new AbortController().signal, storageRoot: "/x", attemptDir: "/x/a", size }, qa, format, async () => p, async () => small);
    expect(await at({ ...probed, width, height })).toEqual([]);
    expect((await at(probed)).join(" ")).toContain(`expected ${size}`);
  });
});
