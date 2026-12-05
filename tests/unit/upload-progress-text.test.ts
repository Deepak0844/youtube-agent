import { describe, expect, it } from "vitest";
import { formatEta, formatSpeed, progressLine } from "@/server/core/upload-progress-text";

const NOW = Date.parse("2026-12-05T12:00:00Z");
const base = { status: "uploading" as const, bytesSent: 420_000, bytesTotal: 1_000_000, speedBps: null, etaSec: null, retryUntil: null, unclear: false, canContinue: false };

describe("upload progress text", () => {
  it("formats speed", () => {
    expect(formatSpeed(1_258_291)).toBe("1.2 MB/s");
    expect(formatSpeed(348_160)).toBe("340 KB/s");
    expect(formatSpeed(500)).toBe("under 1 KB/s");
  });

  it("formats time left", () => {
    expect(formatEta(45)).toBe("under a minute");
    expect(formatEta(185)).toBe("3 min");
    expect(formatEta(5400)).toBe("90 min");
  });

  it("uploading with speed shows percent, speed and time left", () => {
    expect(progressLine({ ...base, speedBps: 1_258_291, etaSec: 185 }, NOW)).toBe("Uploading · 42% · 1.2 MB/s · about 3 min left");
  });

  it("hides speed and time left until there is data", () => {
    expect(progressLine(base, NOW)).toBe("Uploading · 42%");
  });

  it("while waiting after a drop says it is trying again", () => {
    expect(progressLine({ ...base, retryUntil: new Date(NOW + 26 * 60_000 - 5_000).toISOString() }, NOW)).toBe("Internet trouble - trying again (26 min left) · 42% kept");
  });

  it("a past retry time is ignored", () => {
    expect(progressLine({ ...base, retryUntil: new Date(NOW - 1000).toISOString() }, NOW)).toBe("Uploading · 42%");
  });

  it("an unclear upload that can continue says how much was sent", () => {
    expect(progressLine({ ...base, status: "upload_failed", unclear: true, canContinue: true }, NOW)).toBe("About 42% was sent.");
  });

  it("nothing for other states", () => {
    expect(progressLine({ ...base, status: "uploaded" }, NOW)).toBeNull();
    expect(progressLine({ ...base, status: "uploading", bytesTotal: null }, NOW)).toBe("Uploading");
  });
});
