import { describe, expect, it } from "vitest";
import { parseWatermark, pngProblem, WATERMARK_MAX_BYTES } from "@/server/core/watermark";
import { pngHeader as png } from "../support/png-header";

describe("watermark rules", () => {
  it("accepts only a small PNG", () => {
    expect(pngProblem(png(300, 100))).toBeNull();
    expect(pngProblem(Buffer.from("JFIF"))).toMatch(/PNG/);
    expect(pngProblem(png(5000, 10))).toMatch(/4000/);
    expect(pngProblem(png(0, 10))).toMatch(/4000/);
    expect(pngProblem(Buffer.concat([png(10, 10), Buffer.alloc(WATERMARK_MAX_BYTES)]))).toMatch(/1 MB/);
  });
  it("checks the text, the corner and the kind", () => {
    const base = { kind: "text", corner: "top-right", text: "My Channel", png: png(300, 100) };
    expect(parseWatermark(base).ok).toBe(true);
    expect(parseWatermark({ ...base, text: "@mychannel" }).ok).toBe(true);
    for (const bad of [{ text: "  " }, { text: "x".repeat(41) }, { text: "a\nb" }, { corner: "middle" }, { kind: "gif" }, { png: null }, { png: Buffer.from("JFIF") }, { text: "youtube.com/@mine" }, { text: "My YouTube" }, { text: "youtu.be/x" }, { text: "www.mine.in" }, { text: "TikTok @mine" }])
      expect(parseWatermark({ ...base, ...bad }).ok, JSON.stringify(Object.keys(bad))).toBe(false);
    expect(parseWatermark({ ...base, kind: "none" })).toEqual({ ok: true, value: { kind: "none" } });
    expect(parseWatermark({ ...base, kind: "logo", png: null })).toEqual({ ok: true, value: { kind: "logo", corner: "top-right", text: "", png: null } });
  });
});
