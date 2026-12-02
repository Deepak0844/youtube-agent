import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { WatermarkCorner, WatermarkKind } from "@/server/core/watermark";
import type { StageContext } from "@/server/core/stage-handler";
import { ffmpegRunner } from "@/server/mango/tools";
import { stampWatermark } from "@/server/mango/watermark";

// The mark on a real video made with ffmpeg: 2 s of black, 360x640.
let root: string;
const at = (...p: string[]) => path.join(root, ...p);
beforeEach(() => { root = realpathSync(mkdtempSync(path.join(tmpdir(), "wmark-"))); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
const ff = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 32 * 1024 * 1024 });

function film(sound = true): string {
  const f = at("final.mp4");
  ff("-f", "lavfi", "-i", "color=c=black:s=360x640:r=24:d=2", ...(sound ? ["-f", "lavfi", "-i", "sine=f=300:d=2"] : []), "-pix_fmt", "yuv420p", "-t", "2", f);
  return f;
}
function white(w: number, h: number): Buffer {
  ff("-f", "lavfi", "-i", `color=c=white:s=${w}x${h}`, "-frames:v", "1", at("mark.png"));
  return readFileSync(at("mark.png"));
}
const stamp = (file: string, png: Buffer, corner: WatermarkCorner = "top-right", kind: WatermarkKind = "logo") =>
  stampWatermark({ file, mark: { kind, corner, text: "", png }, frame: { width: 360, height: 640 }, tmpDir: root, ffmpeg: ffmpegRunner({ attemptDir: root, signal: new AbortController().signal, claim: { stageRunId: "r1" } } as unknown as StageContext) });
/** The box around everything that is not black in the frame at `t`. */
function lit(file: string, t: number) {
  const g = ff("-ss", String(t), "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-");
  const b = { x0: 360, y0: 640, x1: -1, y1: -1, peak: 0 };
  for (let i = 0; i < g.length; i++) {
    if (g[i]! < 60) continue;
    const x = i % 360, y = Math.floor(i / 360);
    b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y); b.peak = Math.max(b.peak, g[i]!);
  }
  return b;
}
const sound = (file: string) => ff("-i", file, "-map", "0:a", "-c", "copy", "-f", "md5", "-").toString();
// 360x640: shorter side 360, gap 14, logo box 54x54.
const near = (got: number, want: number) => expect(Math.abs(got - want), `${got} is not ${want}`).toBeLessThanOrEqual(2);

describe("stampWatermark", () => {
  it("puts the mark top right for the whole film, see-through, and keeps the sound", async () => {
    const f = film();
    const before = sound(f);
    await stamp(f, white(200, 100));
    for (const t of [0.1, 1.9]) {
      const b = lit(f, t);
      near(b.x1, 360 - 14 - 1); near(b.x0, 360 - 14 - 54); near(b.y0, 14); near(b.y1, 14 + 27 - 1);
      expect(b.peak).toBeGreaterThan(140);
      expect(b.peak).toBeLessThan(215);
    }
    expect(sound(f)).toBe(before);
    expect(readdirSync(root).filter((n) => n.endsWith(".mp4"))).toEqual(["final.mp4"]);
  }, 60_000);
  it("puts the mark bottom left", async () => {
    const f = film();
    await stamp(f, white(200, 100), "bottom-left");
    const b = lit(f, 1);
    near(b.x0, 14); near(b.y1, 640 - 14 - 1);
  }, 60_000);
  it("keeps a very wide and a very tall logo inside its box", async () => {
    for (const [w, h] of [[2000, 20], [20, 2000]] as const) {
      const f = film();
      await stamp(f, white(w, h));
      const b = lit(f, 1);
      expect(b.x1 - b.x0 + 1, `${w}x${h}`).toBeLessThanOrEqual(56);
      expect(b.y1 - b.y0 + 1, `${w}x${h}`).toBeLessThanOrEqual(56);
      expect(b.y1).toBeGreaterThanOrEqual(0);
    }
  }, 120_000);
  it("sizes text by height, and caps a long strip at 80% of the width", async () => {
    let f = film();
    await stamp(f, white(400, 100), "top-right", "text");
    let b = lit(f, 1);
    near(b.y1 - b.y0 + 1, 14);
    f = film();
    await stamp(f, white(4000, 100), "top-right", "text");
    b = lit(f, 1);
    near(b.x1 - b.x0 + 1, 288);
    expect(b.x0).toBeGreaterThan(0);
  }, 120_000);
  it("stamps a film with no sound", async () => {
    const f = film(false);
    await stamp(f, white(200, 100));
    expect(lit(f, 1).x1).toBeGreaterThan(300);
    expect(() => sound(f)).toThrow();
  }, 60_000);
  it("a damaged picture is a failure naming the watermark, and the film is untouched", async () => {
    const f = film();
    const before = readFileSync(f);
    writeFileSync(at("x"), "");
    await expect(stamp(f, Buffer.from("\x89PNG\r\n\x1a\nbroken", "latin1"))).rejects.toThrow(/watermark could not be added/i);
    expect(readFileSync(f).equals(before)).toBe(true);
    expect(readdirSync(root).filter((n) => n.endsWith(".mp4"))).toEqual(["final.mp4"]);
  }, 60_000);
});
