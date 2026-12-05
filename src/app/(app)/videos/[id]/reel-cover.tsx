"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { saveReelCoverAction, type IgState } from "./instagram-actions";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";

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

function draw(c: HTMLCanvasElement, v: HTMLVideoElement, text: string) {
  const g = c.getContext("2d");
  if (!g) return;
  // cover-fit the frame (a wide film is cropped to its middle)
  const s = Math.max(W / v.videoWidth, H / v.videoHeight);
  const dw = v.videoWidth * s, dh = v.videoHeight * s;
  g.drawImage(v, (W - dw) / 2, (H - dh) / 2, dw, dh);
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

export function ReelCover({ src, title, videoId, canPost = false }: { src: string; title: string; videoId: string; canPost?: boolean }) {
  const [saved, saveCover, saving] = useActionState<IgState, FormData>(saveReelCoverAction, {});
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [text, setText] = useState(title);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(0);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const v = video.current;
    if (v && canvas.current && ready) draw(canvas.current, v, text);
  }, [text, ready]);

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
    <div data-testid="reel-cover" className="relative flex min-w-0 flex-col gap-3">
      <video
        ref={video} src={src} preload="auto" muted playsInline aria-hidden className="pointer-events-none absolute h-px w-px opacity-0"
        onLoadedMetadata={(e) => { setLength(e.currentTarget.duration || 0); seek(Math.min(1, (e.currentTarget.duration || 0) / 2)); }}
        onSeeked={() => setReady(true)}
      />
      <canvas ref={canvas} width={W} height={H} aria-label="Reel cover preview" className="h-auto w-full max-w-[270px] rounded-card bg-raised" />
      <label className="flex max-w-[40ch] flex-col gap-1 text-body">Frame
        <input type="range" min={0} max={Math.max(0, length - 0.05)} step={0.1} value={at} onChange={(e) => seek(Number(e.target.value))} disabled={!length} aria-valuetext={`${at.toFixed(1)} seconds`} />
      </label>
      <label className="flex max-w-[60ch] flex-col gap-1 text-body">Text on the cover (empty: none)
        <Input value={text} maxLength={80} onChange={(e) => setText(e.target.value)} />
      </label>
      <p className="m-0 text-small text-muted">The text stays inside the part your profile grid shows. When posting, tap Edit cover, then Add from camera roll.</p>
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
  );
}
