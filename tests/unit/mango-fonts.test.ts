import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FONT_FAMILIES, fontTool } from "@/server/mango/fonts";

// SECURITY CONTROL: the only download a film can ask for. Two hosts, open-licence families only, our own stylesheet.
let film: string;
let asked: string[];
beforeEach(() => { film = realpathSync(mkdtempSync(path.join(tmpdir(), "mfont-"))); asked = []; });
afterEach(() => rmSync(film, { recursive: true, force: true }));

const CSS = (u = "https://fonts.gstatic.com/s/jost/v1/latin.woff2") => `/* latin */
@font-face {
  font-family: 'Jost';
  font-style: normal;
  font-weight: 400;
  src: url(${u}) format('woff2');
  unicode-range: U+0000-00FF, U+0131;
}
@font-face { font-family: 'Jost'; font-style: normal; font-weight: 600; src: url(https://fonts.gstatic.com/s/jost/v1/600.woff2) format('woff2'); }`;
const woff = Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(100)]);
const fetcher = (css = CSS(), file: () => Response = () => new Response(woff)) => async (url: string, init: RequestInit | undefined, o: { mode: string; maxRedirects?: number }) => {
  asked.push(url);
  expect(o).toMatchObject({ mode: "indirect", maxRedirects: 0 });
  if (url.startsWith("https://fonts.googleapis.com/")) { expect(new Headers(init?.headers).get("user-agent")).toMatch(/Mozilla/); return new Response(css); }
  return file();
};
const run = (a: unknown, f = fetcher()) => fontTool({ filmDir: film, fetch: f as never }).run(a);

describe("fetch_font", () => {
  it("saves the font files and writes its own stylesheet", async () => {
    const out = await run({ family: "Jost", weights: [400, 600] });
    expect(asked[0]).toBe("https://fonts.googleapis.com/css2?family=Jost:wght@400;600&display=block");
    expect(readdirSync(path.join(film, "fonts")).sort()).toEqual(["CREDITS-Jost.txt", "Jost-400-0.woff2", "Jost-600-1.woff2", "Jost.css"]);
    const css = readFileSync(path.join(film, "fonts", "Jost.css"), "utf8");
    expect(css).toContain("src:url('Jost-400-0.woff2') format('woff2')");
    expect(css).toContain("unicode-range:U+0000-00FF, U+0131");
    expect(css).not.toContain("gstatic");
    expect((out[0] as { text: string }).text).toContain('<link rel="stylesheet" href="fonts/Jost.css">');
    expect((out[0] as { text: string }).text).toContain("SIL Open Font License");
  });
  it("asks only for the letters given, when text is given", async () => {
    await run({ family: "Noto Sans Tamil", weights: [700], text: "வணக்கம் & co" });
    expect(asked[0]).toBe(`https://fonts.googleapis.com/css2?family=Noto+Sans+Tamil:wght@700&display=block&text=${encodeURIComponent("வணக்கம் & co")}`);
  });
  it("refuses a family off the list and bad input before any download", async () => {
    for (const bad of [{ family: "Comic Sans MS", weights: [400] }, { family: "Jost", weights: [] }, { family: "Jost", weights: [450] }, { family: "Jost", weights: [100, 200, 300, 400, 500, 600, 700] }, { family: "Jost", weights: [400], text: "x".repeat(2001) }, { family: "Jost&text=a", weights: [400] }]) {
      await expect(run(bad), JSON.stringify(bad)).rejects.toMatchObject({ toolMessage: true });
    }
    expect(asked).toEqual([]);
    expect(FONT_FAMILIES).toContain("Jost");
  });
  it("refuses a font file on any other host, a redirect, a non-font and a huge file, and keeps nothing", async () => {
    for (const css of [CSS("https://evil.example/x.woff2"), CSS("http://fonts.gstatic.com/x.woff2"), CSS("https://fonts.gstatic.com.evil.example/x.woff2"), "body{}"]) {
      await expect(run({ family: "Jost", weights: [400] }, fetcher(css))).rejects.toMatchObject({ toolMessage: true });
    }
    await expect(run({ family: "Jost", weights: [400] }, fetcher(CSS(), () => new Response(null, { status: 302 })))).rejects.toMatchObject({ toolMessage: true });
    await expect(run({ family: "Jost", weights: [400] }, fetcher(CSS(), () => new Response("<html>")))).rejects.toThrow(/not a font/);
    await expect(run({ family: "Jost", weights: [400] }, fetcher(CSS(), () => new Response(Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(6 * 1024 * 1024)]))))).rejects.toThrow(/too big/);
    expect(readdirSync(path.join(film, "fonts")).filter((f) => f.endsWith(".woff2"))).toEqual([]);
  });
  it("refuses a fonts folder that is a link", async () => {
    const other = path.join(film, "elsewhere");
    mkdirSync(other);
    symlinkSync(other, path.join(film, "fonts"));
    await expect(run({ family: "Jost", weights: [400] })).rejects.toThrow(/fonts folder/);
    expect(readdirSync(other)).toEqual([]);
  });
});
