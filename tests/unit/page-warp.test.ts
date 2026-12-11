import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { warpWindow } from "../../engine-kit/mango/core/render/page-warp.mjs";

// A language version of an Anything in 3D film: the AI wrote the page in the main film's time; the app's loader moves it to
// the new voice (page-warp.json) without touching the page's code.

type Win = { DUR: number; EV: Array<{ t: number; t1?: number; id?: string }>; render: (t: number) => void; TEXTS?: (t: number) => unknown[]; APP_VOICE_T?: number; APP_WARPED?: boolean };
const page = () => {
  const asked: number[] = [], texts: number[] = [];
  const win: Win = { DUR: 5, EV: [{ t: 2.5, id: "n02" }, { t: 1, t1: 3 }], render: (t) => { asked.push(t); }, TEXTS: (t) => (texts.push(t), []) };
  return { win, asked, texts };
};
const SLOW = [[0, 0], [10, 5]];

describe("warpWindow", () => {
  it("moves the length, the events and the drawing time to the new voice", () => {
    const { win, asked, texts } = page();
    warpWindow(win, SLOW);
    expect(win.DUR).toBe(10);
    expect(win.EV).toEqual([{ t: 5, id: "n02" }, { t: 2, t1: 6 }]);
    win.render(4);
    expect(asked).toEqual([2]);
    expect(win.APP_VOICE_T).toBe(4);
    win.TEXTS!(4);
    expect(texts).toEqual([2]);
  });
  it("a second call changes nothing more", () => {
    const { win, asked } = page();
    warpWindow(win, SLOW);
    warpWindow(win, SLOW);
    expect(win.DUR).toBe(10);
    win.render(4);
    expect(asked).toEqual([2]);
  });
  it("refuses anchors that are not at least two ascending pairs of numbers", () => {
    expect(() => warpWindow(page().win, [[0, 0]])).toThrow(/page-warp.json/);
    expect(() => warpWindow(page().win, [[0, 0], [5, Number.NaN]])).toThrow(/page-warp.json/);
    expect(() => warpWindow(page().win, [[0, 0], [5, 5], [4, 6]])).toThrow(/page-warp.json/);
  });
  it("the loader applies it only for page-warp.json, so a Cartoon World page is never stretched twice", () => {
    const src = readFileSync(path.resolve("engine-kit/mango/core/render/page.mjs"), "utf8");
    expect(src).toContain("page-warp.json");
    expect(src).toContain("warpWindow");
    expect(src).not.toMatch(/['"]warp\.json['"]/);
  });
  it("the loader sends the page the whole call, because Playwright passes only one argument (found on a real page)", () => {
    const src = readFileSync(path.resolve("engine-kit/mango/core/render/page.mjs"), "utf8");
    expect(src).toContain("warpWindow.toString()");
    expect(src).not.toContain("page.evaluate(warpWindow, anchors)");
  });
});
