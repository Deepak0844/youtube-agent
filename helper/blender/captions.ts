import { createHash } from "node:crypto";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { CaptionPicture } from "../../src/server/mango/blender-jobs";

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

const SIZE = { caption: 68, label: 52, word: 84 } as const;
const MAX_WIDTH = 960;
const MAX_HEIGHT = 400;
/** A word caption is one line: it is made smaller for a long word, to this size, and further only if it still would not fit. */
const WORD_MIN = 60;
const WORD_WIDEST = 1000; // the kit takes a card up to 1015 px wide

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function captionHtml(text: string, style: CaptionPicture["style"], px: number = SIZE[style]): string {
  const wrap = style === "word" ? "white-space:nowrap" : `max-width:${MAX_WIDTH}px;white-space:pre-line;overflow-wrap:anywhere`;
  return `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><body style="margin:0;background:transparent"><div id="c" style="display:inline-block;box-sizing:border-box;${wrap};text-align:center;font:700 ${px}px/1.38 'Tamil Sangam MN','Arial Rounded MT Bold',sans-serif;color:#fff;background:#0B0F16;border-radius:${px * 0.45}px;padding:${px * 0.32}px ${px * 0.55}px">${escape(text)}</div>`;
}

const kitChromium = async (kitDir: string): Promise<Chromium> =>
  ((await import(pathToFileURL(path.join(kitDir, "node_modules/playwright-core/index.mjs")).href)) as { chromium: Chromium }).chromium;

/**
 * Writes `<id>.png` (transparent around the card) for every text, and index.json with each picture's size in pixels.
 * Nothing is drawn when the same pictures are there already: a film is asked about before every set of stills.
 */
export async function drawCaptions(pageKitDir: string, texts: CaptionPicture[], outDir: string, chromium?: Chromium): Promise<void> {
  const hash = createHash("sha256").update(JSON.stringify(texts.map((t) => [t.id, captionHtml(t.text, t.style)]))).digest("hex");
  const there = await readFile(path.join(outDir, "index.json"), "utf8")
    .then(async (body) => {
      if ((JSON.parse(body) as Record<string, unknown>)["#hash"] !== hash) return false;
      await Promise.all(texts.map((t) => access(path.join(outDir, `${t.id}.png`))));
      return true;
    })
    .catch(() => false);
  if (there) return;
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  const browser = await (chromium ?? (await kitChromium(pageKitDir))).launch({ chromiumSandbox: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1080, height: 600 }, javaScriptEnabled: false, serviceWorkers: "block", offline: true });
    await context.route("**/*", (r) => r.abort());
    const page = await context.newPage();
    const index: Record<string, string | { file: string; w: number; h: number }> = { "#hash": hash };
    for (const t of texts) {
      const card = page.locator("#c");
      const measure = async (px?: number) => {
        await page.setContent(captionHtml(t.text, t.style, px));
        return card.boundingBox();
      };
      let box = await measure();
      if (t.style === "word" && box && box.width > MAX_WIDTH) {
        let px = Math.max(WORD_MIN, Math.floor((SIZE.word * MAX_WIDTH) / box.width));
        box = await measure(px);
        if (box && box.width > WORD_WIDEST) box = await measure((px = Math.floor((px * WORD_WIDEST) / box.width)));
      }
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
