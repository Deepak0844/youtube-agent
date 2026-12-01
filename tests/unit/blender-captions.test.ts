import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { captionHtml, drawCaptions, type Chromium } from "../../helper/blender/captions";
import type { FilmText } from "@/server/mango/blender-jobs";

// SECURITY CONTROL: this Chrome runs outside the Blender sandbox on words an AI wrote. They stay words: no markup, no
// scripts, no network, and Chrome's own sandbox is on.

const text = (over: Partial<FilmText> = {}): FilmText => ({ id: "a", text: "Heat", style: "caption", t0: 0, t1: 3, ...over });

function fake(height = 120) {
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
                locator: () => ({ boundingBox: async () => ({ x: 0, y: 0, width: 400.4, height }), screenshot: async () => Buffer.alloc(0) }),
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
    expect(captionHtml("x", "caption")).toContain("60px/1.38");
    expect(captionHtml("x", "label")).toContain("40px/1.38");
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
    expect(JSON.parse(readFileSync(path.join(out, "index.json"), "utf8"))).toEqual({ a: { file: "a.png", w: 400, h: 120 }, b: { file: "b.png", w: 400, h: 120 } });
    rmSync(out, { recursive: true, force: true });
  });
  it("names the caption that is too long, and still closes Chrome", async () => {
    const { chromium, seen } = fake(401);
    const out = mkdtempSync(path.join(tmpdir(), "cap-"));
    await expect(drawCaptions("/kit", [text({ id: "long-one" })], out, chromium)).rejects.toThrow('Caption "long-one" is too long: shorten it.');
    expect(seen.closed).toBe(1);
    rmSync(out, { recursive: true, force: true });
  });
});
