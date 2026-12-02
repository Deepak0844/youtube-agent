import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { captionHtml, drawCaptions, type Chromium } from "../../helper/blender/captions";
import type { CaptionPicture } from "@/server/mango/blender-jobs";

// SECURITY CONTROL: this Chrome runs outside the Blender sandbox on words an AI wrote. They stay words: no markup, no
// scripts, no network, and Chrome's own sandbox is on.

const text = (over: Partial<CaptionPicture> = {}): CaptionPicture => ({ id: "a", text: "Heat", style: "caption", ...over });

/** `width` is what a card measures at the font size its page asks for. */
function fake(height = 120, width: (px: number) => number = () => 400.4) {
  const seen = { launch: [] as unknown[], context: [] as unknown[], html: [] as string[], aborted: 0, closed: 0 };
  const chromium: Chromium = {
    async launch(o) {
      seen.launch.push(o);
      return {
        async newContext(c) {
          seen.context.push(c);
          return {
            async route(_pattern, handler) { await handler({ abort: async () => { seen.aborted++; } }); },
            async newPage() {
              return {
                async setContent(h: string) { seen.html.push(h); },
                locator: () => ({ boundingBox: async () => ({ x: 0, y: 0, width: width(Number(/(\d+)px\/1\.38/.exec(seen.html.at(-1)!)![1])), height }), screenshot: async (o: { path: string }) => writeFileSync(o.path, "PNG") }),
              };
            },
          };
        },
        async close() { seen.closed++; },
      };
    },
  };
  return { chromium, seen };
}

describe("caption pictures", () => {
  it("keeps markup as plain words", () => {
    const html = captionHtml(`<img src=x onerror=alert(1)> "&'`, "caption");
    expect(html).not.toContain("<img");
    expect(html).toContain("&#60;img");
    expect(html).toContain("&#34;&#38;&#39;");
    expect(html).toContain("default-src 'none'");
  });
  it("uses the two sizes and keeps line breaks, Tamil as written", () => {
    expect(captionHtml("x", "caption")).toContain("68px/1.38");
    expect(captionHtml("x", "label")).toContain("52px/1.38");
    const tamil = "வெப்பம் உள்ளே\nபரவும்";
    expect(captionHtml(tamil, "caption")).toContain(tamil);
    expect(captionHtml(tamil, "caption")).toContain("white-space:pre-line");
  });
  it("launches Chrome sandboxed, without scripts or network, and closes it", async () => {
    const { chromium, seen } = fake();
    const out = mkdtempSync(path.join(tmpdir(), "cap-"));
    await drawCaptions("/kit", [text(), text({ id: "b", style: "label" })], out, chromium);
    expect(seen.launch).toEqual([expect.objectContaining({ chromiumSandbox: true })]);
    expect(seen.context).toEqual([expect.objectContaining({ javaScriptEnabled: false })]);
    expect(seen.aborted).toBe(1);
    expect(seen.closed).toBe(1);
    expect(JSON.parse(readFileSync(path.join(out, "index.json"), "utf8"))).toMatchObject({ a: { file: "a.png", w: 400, h: 120 }, b: { file: "b.png", w: 400, h: 120 } });
    rmSync(out, { recursive: true, force: true });
  });
  it("names the caption that is too long, and still closes Chrome", async () => {
    const { chromium, seen } = fake(401);
    const out = mkdtempSync(path.join(tmpdir(), "cap-"));
    await expect(drawCaptions("/kit", [text({ id: "long-one" })], out, chromium)).rejects.toThrow('Caption "long-one" is too long: shorten it.');
    expect(seen.closed).toBe(1);
    rmSync(out, { recursive: true, force: true });
  });
  it("draws a word caption at 84 px on one line, and smaller only when a long word needs it", async () => {
    const size = (h: string) => Number(/(\d+)px\/1\.38/.exec(h)![1]);
    const drawn = async (width: (px: number) => number) => {
      const { chromium, seen } = fake(120, width);
      const out = mkdtempSync(path.join(tmpdir(), "cap-"));
      await drawCaptions("/kit", [text({ style: "word" })], out, chromium);
      rmSync(out, { recursive: true, force: true });
      return seen.html.map(size);
    };
    expect(captionHtml("x", "word")).toContain("84px/1.38");
    expect(captionHtml("x", "word")).toContain("white-space:nowrap");
    expect(await drawn((px) => px * 8)).toEqual([84]); // 672 px: fits
    expect(await drawn((px) => px * 13)).toEqual([84, 73]); // 1092 px is too wide
    expect(await drawn((px) => px * 16.5)).toEqual([84, 60]); // never below 60 while the picture can hold it
    expect(await drawn((px) => px * 20)).toEqual([84, 60, 50]); // a word wider than the picture is made smaller, never cut
  });
  it("does not draw the same captions twice", async () => {
    const { chromium, seen } = fake();
    const out = mkdtempSync(path.join(tmpdir(), "cap-"));
    const two = [text(), text({ id: "w-0001", style: "word" })];
    await drawCaptions("/kit", two, out, chromium);
    await drawCaptions("/kit", two, out, chromium);
    expect(seen.launch).toHaveLength(1);
    await drawCaptions("/kit", [text({ text: "Cold" })], out, chromium);
    expect(seen.launch).toHaveLength(2);
    expect(Object.keys(JSON.parse(readFileSync(path.join(out, "index.json"), "utf8")) as object).sort()).toEqual(["#hash", "a"]);
    rmSync(path.join(out, "a.png")); // a picture that went missing is drawn again
    await drawCaptions("/kit", [text({ text: "Cold" })], out, chromium);
    expect(seen.launch).toHaveLength(3);
    rmSync(out, { recursive: true, force: true });
  });
});
