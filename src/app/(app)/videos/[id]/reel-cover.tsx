"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/ui/primitives/button";
import { saveReelCoverAction, type IgState } from "./instagram-actions";

// The Reel cover, made in the browser from a frame of the film: no server, no cost. 1080x1920 is what Instagram takes. The profile
// grid shows only the middle 1080x1440, so the text stays inside it.
const W = 1080, H = 1920, GRID_TOP = (H - 1440) / 2;
const FONT = 'bold 84px system-ui, -apple-system, "Segoe UI", "Noto Sans Tamil", sans-serif';

/** Splits text into lines that fit `max` pixels, at most `cap` lines (the last ends in "..."). */
export function wrapLines(text: string, fits: (s: string) => boolean, cap = 4): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (fits(next) || !line) { line = next; continue; }
    lines.push(line);
    line = word;
  }
  if (line) lines.push(line);
  if (lines.length <= cap) return lines;
  const kept = lines.slice(0, cap);
  kept[cap - 1] = `${kept[cap - 1]}...`;
  return kept;
}

/** A frame of the film (the video, or one of its pictures without captions) and its size. */
type Frame = { from: CanvasImageSource; w: number; h: number };

function draw(c: HTMLCanvasElement, f: Frame, text: string) {
  const g = c.getContext("2d");
  if (!g || !(f.w > 0 && f.h > 0)) return;
  // cover-fit the frame (a wide film is cropped to its middle)
  const s = Math.max(W / f.w, H / f.h);
  const dw = f.w * s, dh = f.h * s;
  g.drawImage(f.from, (W - dw) / 2, (H - dh) / 2, dw, dh);
  if (!text.trim()) return;
  g.font = FONT;
  const lines = wrapLines(text, (l) => g.measureText(l).width <= W - 160);
  const lh = 100, pad = 44, top = GRID_TOP + 120;
  g.fillStyle = "rgba(0,0,0,0.62)";
  g.beginPath();
  g.roundRect(60, top - pad, W - 120, lines.length * lh + pad * 2, 36);
  g.fill();
  g.fillStyle = "#ffffff";
  g.textAlign = "center";
  g.textBaseline = "top";
  lines.forEach((l, i) => g.fillText(l, W / 2, top + i * lh + 6));
}

/** `stills`: pictures of the film without captions (Mango world films). With them the owner picks one; without, a frame of the video. */
export function ReelCover({ src, title, videoId, canPost = false, stills = [] }: { src: string; title: string; videoId: string; canPost?: boolean; stills?: string[] }) {
  const [saved, saveCover, saving] = useActionState<IgState, FormData>(saveReelCoverAction, {});
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [text, setText] = useState(title);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(0);
  const [ready, setReady] = useState(false);
  const [pick, setPick] = useState(0);
  const picture = useRef<HTMLImageElement | null>(null);
  const clean = stills.length > 0;

  // a picture without captions: loaded, then drawn like a frame
  useEffect(() => {
    if (!clean) return;
    const img = new Image();
    img.onload = () => { picture.current = img; setReady(true); };
    img.src = stills[Math.min(pick, stills.length - 1)]!;
    return () => { img.onload = null; };
  }, [clean, stills, pick]);

  useEffect(() => {
    if (!canvas.current || !ready) return;
    const img = picture.current, v = video.current;
    if (clean && img) draw(canvas.current, { from: img, w: img.naturalWidth, h: img.naturalHeight }, text);
    else if (!clean && v) draw(canvas.current, { from: v, w: v.videoWidth, h: v.videoHeight }, text);
  }, [text, ready, clean]);

  const seek = (t: number) => {
    setAt(t);
    setReady(false);
    if (video.current) video.current.currentTime = t;
  };
  const download = () => canvas.current?.toBlob((b) => {
    if (!b) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = `reel-cover-${videoId}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, "image/png");

  return (
    <div data-testid="reel-cover" className="relative grid min-w-0 gap-4 sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:items-start">
      {clean ? null : (
        <video
          ref={video} src={src} preload="auto" muted playsInline aria-hidden className="pointer-events-none absolute h-px w-px opacity-0"
          onLoadedMetadata={(e) => { setLength(e.currentTarget.duration || 0); seek(Math.min(1, (e.currentTarget.duration || 0) / 2)); }}
          onSeeked={() => setReady(true)}
        />
      )}
      <canvas ref={canvas} width={W} height={H} aria-label="Reel cover preview" className="h-auto w-full max-w-[8.5rem] rounded-control border border-border bg-page" />
      <div className="flex min-w-0 flex-col gap-3">
        {clean ? (
          <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
            <legend className="text-small font-medium text-muted">Picture (without captions)</legend>
            <div className="flex flex-wrap gap-2">
              {stills.map((s, i) => (
                <button
                  key={s} type="button" onClick={() => { if (i !== pick) { setReady(false); setPick(i); } }} aria-pressed={pick === i} aria-label={`Picture ${i + 1}`}
                  className={`min-h-11 overflow-hidden rounded-control border-2 p-0 ${pick === i ? "border-[var(--color-accent,currentColor)]" : "border-transparent"}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- a signed media link, not an optimisable asset */}
                  <img src={s} alt="" className="block h-16 w-auto" loading="lazy" />
                </button>
              ))}
            </div>
          </fieldset>
        ) : (
          <label className="flex flex-col gap-1 text-small font-medium text-muted">Frame ({at.toFixed(1)}s)
            <input type="range" min={0} max={Math.max(0, length - 0.05)} step={0.1} value={at} onChange={(e) => seek(Number(e.target.value))} disabled={!length} aria-valuetext={`${at.toFixed(1)} seconds`} className="w-full" />
          </label>
        )}
        <label className="flex flex-col gap-1 text-small font-medium text-muted">Text on the cover (empty: none)
          <input value={text} maxLength={80} onChange={(e) => setText(e.target.value)} className="w-full rounded-control border border-control bg-page px-3 py-2 text-body text-text" />
        </label>
        <p className="m-0 text-small text-muted">Stays centered inside the profile grid. When posting, tap Edit cover → Add from camera roll.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={download} disabled={!ready}>Download cover</Button>
          {canPost ? (
            <Button type="button" variant="secondary" disabled={!ready || saving} onClick={() => canvas.current?.toBlob((b) => {
              if (!b) return;
              const f = new FormData();
              f.set("videoId", videoId);
              f.set("cover", b, "cover.jpg");
              saveCover(f);
            }, "image/jpeg", 0.9)}>Use for posting</Button>
          ) : null}
        </div>
        {saved.message ? <p role={saved.ok ? "status" : "alert"} className={`m-0 text-small ${saved.ok ? "text-muted" : "text-negative"}`}>{saved.message}</p> : null}
      </div>
    </div>
  );
}
