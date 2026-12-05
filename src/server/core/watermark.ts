// The rules of a channel's watermark. Pure: no IO.

export const WATERMARK_CORNERS = ["top-right", "top-left", "bottom-right", "bottom-left"] as const;
export type WatermarkCorner = (typeof WATERMARK_CORNERS)[number];
export type WatermarkKind = "text" | "logo";
export const WATERMARK_TEXT_MAX = 40;
export const WATERMARK_MAX_BYTES = 1_048_576;
const MAX_SIDE = 4000;
/** Another app's name or link on the picture: Instagram shows such Reels to fewer people, and the same film goes there too. */
const OTHER_APP = /youtu\.?be|tiktok|https?:|www\.|\.com\b/i;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export interface Watermark { kind: WatermarkKind; corner: WatermarkCorner; text: string; png: Buffer }

/** Why this file cannot be a watermark, or null. Reads the header only: a damaged picture is found when it is drawn. */
export function pngProblem(b: Buffer): string | null {
  if (b.length > WATERMARK_MAX_BYTES) return "The picture is larger than 1 MB.";
  if (b.length < 24 || !PNG_SIGNATURE.every((v, i) => b[i] === v) || b.toString("ascii", 12, 16) !== "IHDR") return "The picture must be a PNG file.";
  const sides = [b.readUInt32BE(16), b.readUInt32BE(20)];
  return sides.every((s) => s >= 1 && s <= MAX_SIDE) ? null : `Each side of the picture must be 1 to ${MAX_SIDE} pixels.`;
}

export type WatermarkInput = { kind: string; corner: string; text: string; png: Buffer | null };
type Parsed = { ok: true; value: { kind: "none" } | { kind: WatermarkKind; corner: WatermarkCorner; text: string; png: Buffer | null } } | { ok: false; reason: string };

/** `png: null` is allowed for a logo only: it means "keep the saved one", which the database layer checks. */
export function parseWatermark(raw: WatermarkInput): Parsed {
  const no = (reason: string): Parsed => ({ ok: false, reason });
  if (raw.kind === "none") return { ok: true, value: { kind: "none" } };
  if (raw.kind !== "text" && raw.kind !== "logo") return no("Pick none, text or logo.");
  const corner = WATERMARK_CORNERS.find((c) => c === raw.corner);
  if (!corner) return no("Pick a corner from the list.");
  const text = raw.kind === "text" ? raw.text.trim() : "";
  if (raw.kind === "text") {
    if (!text || text.length > WATERMARK_TEXT_MAX || /[\r\n]/.test(text)) return no(`Enter one line of 1 to ${WATERMARK_TEXT_MAX} characters.`);
    if (OTHER_APP.test(text)) return no("Leave out YouTube, TikTok and links: Instagram shows Reels with another app's name to fewer people. Use the channel name or @handle.");
    if (!raw.png) return no("The text could not be turned into a picture. Try again.");
  }
  const why = raw.png ? pngProblem(raw.png) : null;
  return why ? no(why) : { ok: true, value: { kind: raw.kind, corner, text, png: raw.png } };
}
