import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import type { Watermark } from "@/server/core/watermark";
import type { Ffmpeg } from "./tools";

// The channel's mark laid on the finished film, for its whole length. The picture is encoded again; the sound is copied.

const OPACITY = 0.7;
const LOGO_SHARE = 0.15;
const TEXT_HEIGHT_SHARE = 0.04;
const TEXT_MAX_WIDTH_SHARE = 0.8;
const GAP_SHARE = 0.04;

/** Replaces `file` with a stamped copy. On any failure `file` is left as it was. */
export async function stampWatermark(a: { file: string; mark: Watermark; frame: { width: number; height: number }; tmpDir: string; ffmpeg: Ffmpeg }): Promise<void> {
  const short = Math.min(a.frame.width, a.frame.height);
  const text = a.mark.kind === "text";
  const w = Math.round(a.frame.width * (text ? TEXT_MAX_WIDTH_SHARE : LOGO_SHARE));
  const h = Math.round(short * (text ? TEXT_HEIGHT_SHARE : LOGO_SHARE));
  const gap = Math.round(short * GAP_SHARE);
  const x = a.mark.corner.endsWith("left") ? `${gap}` : `W-w-${gap}`;
  const y = a.mark.corner.startsWith("top") ? `${gap}` : `H-h-${gap}`;
  const filter = `[1:v]format=rgba,scale=${w}:${h}:force_original_aspect_ratio=decrease,colorchannelmixer=aa=${OPACITY}[m];[0:v][m]overlay=${x}:${y}[v]`;
  const png = path.join(a.tmpDir, "watermark.png");
  const out = `${a.file}.stamped.mp4`;
  try {
    await writeFile(png, a.mark.png);
    await a.ffmpeg(["-y", "-v", "error", "-i", a.file, "-i", png, "-filter_complex", filter, "-map", "[v]", "-map", "0:a?", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", out]);
    await rename(out, a.file);
  } catch (e) {
    await rm(out, { force: true });
    if (!(e instanceof KnownFailure)) throw e;
    throw new KnownFailure(`The watermark could not be added: ${e.message}`.slice(0, 400));
  }
}
