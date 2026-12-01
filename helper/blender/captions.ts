import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { FilmText } from "../../src/server/mango/blender-jobs";

// SECURITY CONTROL: 3D captions are drawn as pictures, because Blender's own text breaks Tamil. This Chrome runs on the
// computer itself, outside the Blender sandbox, on words an AI wrote: they are written as character codes, page scripts
// are off, every request is refused and Chrome's own sandbox is on. File names come only from the checked ids.

/** The part of playwright's chromium used here. */
export interface Chromium {
  launch(o: { chromiumSandbox: boolean }): Promise<{
    newContext(o: { viewport: { width: number; height: number }; javaScriptEnabled: boolean; serviceWorkers: "block"; offline: boolean }): Promise<{
      route(pattern: string, handler: (r: { abort(): Promise<void> }) => unknown): Promise<unknown>;
      newPage(): Promise<{
        setContent(html: string): Promise<unknown>;
        locator(selector: string): { boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null>; screenshot(o: { path: string; omitBackground: boolean }): Promise<unknown> };
      }>;
    }>;
    close(): Promise<unknown>;
  }>;
}

const SIZE = { caption: 68, label: 52 } as const;
const MAX_WIDTH = 960;
const MAX_HEIGHT = 400;

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function captionHtml(text: string, style: FilmText["style"]): string {
  const px = SIZE[style];
  return `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><body style="margin:0;background:transparent"><div id="c" style="display:inline-block;box-sizing:border-box;max-width:${MAX_WIDTH}px;white-space:pre-line;overflow-wrap:anywhere;text-align:center;font:700 ${px}px/1.38 'Tamil Sangam MN','Arial Rounded MT Bold',sans-serif;color:#fff;background:#0B0F16;border-radius:${px * 0.45}px;padding:${px * 0.32}px ${px * 0.55}px">${escape(text)}</div>`;
}

const kitChromium = async (kitDir: string): Promise<Chromium> =>
  ((await import(pathToFileURL(path.join(kitDir, "node_modules/playwright-core/index.mjs")).href)) as { chromium: Chromium }).chromium;

/** Writes `<id>.png` (transparent around the card) for every text, and index.json with each picture's size in pixels. */
export async function drawCaptions(pageKitDir: string, texts: FilmText[], outDir: string, chromium?: Chromium): Promise<void> {
  await mkdir(outDir, { recursive: true });
  const browser = await (chromium ?? (await kitChromium(pageKitDir))).launch({ chromiumSandbox: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1080, height: 600 }, javaScriptEnabled: false, serviceWorkers: "block", offline: true });
    await context.route("**/*", (r) => r.abort());
    const page = await context.newPage();
    const index: Record<string, { file: string; w: number; h: number }> = {};
    for (const t of texts) {
      await page.setContent(captionHtml(t.text, t.style));
      const card = page.locator("#c");
      const box = await card.boundingBox();
      if (!box || box.height > MAX_HEIGHT) throw new Error(`Caption "${t.id}" is too long: shorten it.`);
      const file = `${t.id}.png`;
      await card.screenshot({ path: path.join(outDir, file), omitBackground: true });
      index[t.id] = { file, w: Math.round(box.width), h: Math.round(box.height) };
    }
    await writeFile(path.join(outDir, "index.json"), JSON.stringify(index));
  } finally {
    await browser.close();
  }
}
