import { describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import { evaluateQa } from "@/server/core/qa";
import { qaFindings, type Scan } from "@/server/core/qa-findings";
import { lemoQa, qaFindingOpts, qaSizeFor } from "@/worker/stages/qa";

const qa = buildEngineConfig(new Map()).qa;
const probe = (width: number, height: number, durationS: number) => ({ width, height, durationS, hasAudio: true, meanDb: -18, peakDb: -2, loopDiff: null });
const judge = (format: "short" | "long", width: number, height: number, seconds: number) => {
  const { qaConfig } = qaSizeFor(lemoQa(qa, format), format, format === "long" ? "landscape" : undefined);
  return evaluateQa(probe(width, height, seconds), qaConfig, { expectAudio: true, format });
};
const scan = (fps: number): Scan => ({ facts: { durationS: 62, sizeBytes: 1, video: { codec: "h264", width: 1920, height: 1080, fps }, audioCodec: "aac" }, blackRuns: [], freezeRuns: [], lufs: -14, truePeakDb: -1.5, meanDb: -18, narrationS: null });
const fpsWarned = (kind: string, fps: number) => {
  const { size, qaConfig } = qaSizeFor(lemoQa(qa, "long"), "long", "landscape");
  return qaFindings(scan(fps), qaFindingOpts(qaConfig, "long", size, kind)).some((f) => f.id === "fps");
};

describe("lemo films in QA", () => {
  it("passes a tall or wide film of 5 to 180 seconds and fails outside that", () => {
    expect(judge("short", 1080, 1920, 62).pass).toBe(true);
    expect(judge("long", 1920, 1080, 6).pass).toBe(true);
    expect(judge("long", 1920, 1080, 190).pass).toBe(false);
    expect(judge("short", 1920, 1080, 62).pass).toBe(false);
  });
  it("accepts 24 and 30 frames a second; other kinds still expect 30", () => {
    expect(fpsWarned("lemo", 24)).toBe(false);
    expect(fpsWarned("lemo", 30)).toBe(false);
    expect(fpsWarned("lemo", 12)).toBe(true);
    expect(fpsWarned("tsx", 24)).toBe(true);
  });
});
