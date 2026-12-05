import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { runChild } from "@/server/render/child";
import { safeJoin } from "@/server/storage/paths";

// The long video's YouTube thumbnail, made in the app (no render container): a moment from the finished film, or one of the
// owner's own pictures, cut to 1280x720, with the title written on it if the owner asks. Free and local.

export const CARD_W = 1280;
export const CARD_H = 720;
/** YouTube takes a custom thumbnail of at most 2 MB. */
export const CARD_MAX_BYTES = 2 * 1024 * 1024;

export interface StillCardInput {
  /** storage-relative path of the finished film (a frame is taken from it), unless `pictureRef` is given */
  filmRef?: string;
  /** seconds into the film; none = about a third of the way in */
  atS?: number;
  /** storage-relative path of the owner's own picture: used instead of a film frame */
  pictureRef?: string;
  /** written on the card when given */
  title?: string;
  outFile: string;
}
export interface StillThumbnails {
  draw(ctx: StageContext, a: StillCardInput): Promise<{ outPath: string; atS: number | null }>;
}

const TAMIL = /[஀-௿]/;
const FONTS = path.join(process.cwd(), "infra", "render", "fonts");

/** The font file for a title: Tamil script needs Noto Sans Tamil; anything else gets the bold display face. */
export const titleFont = (title: string): { file: string; family: string } =>
  TAMIL.test(title) ? { file: path.join(FONTS, "NotoSansTamil-Variable.ttf"), family: "Noto Sans Tamil Bold" } : { file: path.join(FONTS, "Anton-Regular.ttf"), family: "Anton" };

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Cuts any picture to the card, writes the title over a dark band at the bottom, and keeps it under 2 MB. */
export async function makeCard(picture: Buffer, title?: string): Promise<Buffer> {
  const base = sharp(picture).rotate().resize(CARD_W, CARD_H, { fit: "cover", position: "attention" });
  const layers: OverlayOptions[] = [];
  const text = title?.trim();
  if (text) {
    const band = Buffer.from(`<svg width="${CARD_W}" height="${CARD_H}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.82"/></linearGradient></defs><rect width="${CARD_W}" height="${CARD_H}" fill="url(#g)"/></svg>`);
    layers.push({ input: band, top: 0, left: 0 });
    const f = titleFont(text);
    const words = await sharp({ text: { text: `<span foreground="white">${escape(text.slice(0, 120))}</span>`, font: `${f.family} 72`, fontfile: f.file, width: CARD_W - 120, height: 260, rgba: true, wrap: "word", align: "left" } }).png().toBuffer();
    const m = await sharp(words).metadata();
    layers.push({ input: words, left: 60, top: Math.max(20, CARD_H - 48 - (m.height ?? 0)) });
  }
  const card = base.composite(layers);
  const png = await card.clone().png({ compressionLevel: 9 }).toBuffer();
  if (png.length <= CARD_MAX_BYTES) return png;
  const small = await card.clone().png({ palette: true, quality: 90, compressionLevel: 9 }).toBuffer();
  if (small.length <= CARD_MAX_BYTES) return small;
  throw new KnownFailure("The thumbnail came out over YouTube's 2 MB limit. Pick another moment or picture.");
}

/** The real maker: ffmpeg takes the frame from the film inside the attempt folder, sharp makes the card. */
export function createStillThumbnails(o: { root: string }): StillThumbnails {
  const tool = async (ctx: StageContext, command: "ffmpeg" | "ffprobe", args: string[]) => {
    const lines: string[] = [];
    const r = await runChild({ command, args, cwd: ctx.attemptDir, envAllow: ["PATH"], timeoutMs: 60_000, maxOutputBytes: 256 * 1024, signal: ctx.signal, stageRunId: ctx.claim.stageRunId, onLine: (l) => void lines.push(l) });
    return { code: r.code, out: lines.join("\n") };
  };
  return {
    async draw(ctx, a) {
      let picture: Buffer;
      let atS: number | null = null;
      if (a.pictureRef) {
        picture = await readFile(await safeJoin(o.root, a.pictureRef)).catch(() => {
          throw new KnownFailure("The picture chosen for the thumbnail could not be read. Pick another one.");
        });
      } else {
        if (!a.filmRef) throw new KnownFailure("The film is not made yet, so there is no moment to take the thumbnail from.");
        const film = await safeJoin(o.root, a.filmRef);
        const probe = await tool(ctx, "ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", film]);
        const dur = Number(probe.out.trim().split("\n")[0]);
        if (probe.code !== 0 || !Number.isFinite(dur) || dur <= 0) throw new KnownFailure("The film file could not be read to take a moment from it.");
        atS = Math.round(Math.min(Math.max(a.atS ?? dur / 3, 0), Math.max(0, dur - 0.2)) * 100) / 100;
        const still = path.join(ctx.attemptDir, "still.png");
        const r = await tool(ctx, "ffmpeg", ["-nostdin", "-v", "error", "-ss", String(atS), "-i", film, "-frames:v", "1", "-y", still]);
        if (r.code !== 0) throw new KnownFailure("ffmpeg could not take that moment from the film. Try another time.");
        picture = await readFile(still);
      }
      const outPath = path.join(ctx.attemptDir, a.outFile);
      await writeFile(outPath, await makeCard(picture, a.title));
      return { outPath, atS };
    },
  };
}
