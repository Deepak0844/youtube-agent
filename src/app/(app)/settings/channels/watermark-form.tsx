"use client";

import { startTransition, useActionState, useState, useSyncExternalStore } from "react";
import { WATERMARK_CORNERS, WATERMARK_MAX_BYTES, WATERMARK_TEXT_MAX, type WatermarkCorner, type WatermarkKind } from "@/server/core/watermark";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";
import { Label } from "@/ui/primitives/label";
import { saveWatermarkAction, type WatermarkState } from "./actions";

export type SavedMark = { kind: WatermarkKind; corner: WatermarkCorner; text: string; dataUrl: string } | null;

const CORNER_WORDS: Record<WatermarkCorner, string> = { "top-right": "Top right", "top-left": "Top left", "bottom-right": "Bottom right", "bottom-left": "Bottom left" };
const KINDS = [["none", "None"], ["text", "Text"], ["logo", "Logo image"]] as const;
// The preview is a tall frame 180 px wide, with the same shares the video uses (server/mango/watermark.ts).
const PREVIEW_W = 180;
const GAP = PREVIEW_W * 0.04;

/** The text as a white picture with a soft shadow. Drawn in the browser, so any script (Tamil too) comes out right. */
function drawText(text: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  let size = 128;
  const font = () => `700 ${size}px system-ui, sans-serif`;
  ctx.font = font();
  // The saved picture may be at most 4000 px wide.
  const wide = ctx.measureText(text).width;
  if (wide > 3900) size = Math.floor((size * 3900) / wide);
  ctx.font = font();
  canvas.width = Math.ceil(ctx.measureText(text).width) + 32;
  canvas.height = Math.ceil(size * 1.4);
  ctx.font = font();
  ctx.textBaseline = "middle";
  // These paint the picture that goes on the video, not the screen: they are the same in both themes.
  ctx.fillStyle = "white";
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  ctx.fillText(text, 16, canvas.height / 2);
  return canvas;
}

const dataUrlOf = (file: File) => new Promise<string>((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.readAsDataURL(file); });

export function WatermarkForm({ id, saved }: { id: string; saved: SavedMark }) {
  const [state, run, pending] = useActionState<WatermarkState, FormData>(saveWatermarkAction, {});
  const [kind, setKind] = useState<string>(saved?.kind ?? "none");
  const [corner, setCorner] = useState<WatermarkCorner>(saved?.corner ?? "top-right");
  const [text, setText] = useState(saved?.kind === "text" ? saved.text : "");
  const [picked, setPicked] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // A canvas exists in the browser only: nothing is drawn on the server or before the page has taken over.
  const inBrowser = useSyncExternalStore(() => () => {}, () => true, () => false);
  const drawn = inBrowser && kind === "text" && text.trim() ? drawText(text.trim()).toDataURL("image/png") : null;

  const preview = kind === "text" ? drawn : kind === "logo" ? (picked ?? (saved?.kind === "logo" ? saved.dataUrl : null)) : null;
  const note = problem ?? state.message ?? null;
  const good = !problem && state.ok;

  // Submitted by hand: a form `action` is cleared when it returns, and a refusal must not wipe what was typed.
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setProblem(null);
    if (kind === "text" && text.trim()) {
      const blob = await new Promise<Blob | null>((resolve) => drawText(text.trim()).toBlob(resolve, "image/png"));
      if (blob) data.set("png", blob, "watermark.png");
    }
    const file = data.get("png");
    // A much larger body is refused by the server before the action runs, with no useful message.
    if (file instanceof File && file.size > WATERMARK_MAX_BYTES) return setProblem("The picture is larger than 1 MB.");
    startTransition(() => run(data));
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 pt-2">
      <input type="hidden" name="id" value={id} />
      <fieldset className="flex flex-wrap gap-x-6">
        <legend className="text-small font-medium text-muted">Watermark on new films</legend>
        {KINDS.map(([value, word]) => (
          <label key={value} className="flex min-h-11 items-center gap-3 text-body">
            <input type="radio" name="kind" value={value} checked={kind === value} onChange={() => { setKind(value); setProblem(null); }} className="size-5 accent-[var(--text)]" />
            {word}
          </label>
        ))}
      </fieldset>
      {kind === "text" ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`wm-text-${id}`}>Words</Label>
          <Input id={`wm-text-${id}`} name="text" value={text} onChange={(e) => setText(e.target.value)} required maxLength={WATERMARK_TEXT_MAX} autoComplete="off" placeholder="@yourchannel" />
        </div>
      ) : null}
      {kind === "logo" ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`wm-file-${id}`}>Logo (PNG, up to 1 MB)</Label>
          <input id={`wm-file-${id}`} name="png" type="file" accept="image/png" required={saved?.kind !== "logo"} onChange={async (e) => { setProblem(null); const f = e.target.files?.[0]; setPicked(f ? await dataUrlOf(f) : null); }} className="min-h-11 text-body" />
          {saved?.kind === "logo" ? <span className="text-small text-faint">Leave empty to keep the saved logo.</span> : null}
        </div>
      ) : null}
      {kind !== "none" ? (
        <>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`wm-corner-${id}`}>Corner</Label>
            <select id={`wm-corner-${id}`} name="corner" value={corner} onChange={(e) => setCorner(e.target.value as WatermarkCorner)} className="min-h-11 rounded-card border border-control bg-surface px-3 text-body">
              {WATERMARK_CORNERS.map((c) => <option key={c} value={c}>{CORNER_WORDS[c]}</option>)}
            </select>
          </div>
          {/* Stands for a video frame, so it is dark in both themes: a white mark must show. */}
          <div data-testid="watermark-frame" className="relative overflow-hidden rounded-card border border-border" style={{ width: PREVIEW_W, aspectRatio: "9 / 16", background: "rgb(38 38 38)" }}>
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element -- a data: URL; nothing for next/image to do
              <img
                src={preview}
                alt="Watermark preview"
                className="absolute object-contain opacity-70"
                style={{
                  ...(corner.startsWith("top") ? { top: GAP } : { bottom: GAP }),
                  ...(corner.endsWith("left") ? { left: GAP } : { right: GAP }),
                  ...(kind === "text" ? { maxHeight: PREVIEW_W * 0.04, maxWidth: PREVIEW_W * 0.8 } : { maxHeight: PREVIEW_W * 0.15, maxWidth: PREVIEW_W * 0.15 }),
                }}
              />
            ) : null}
          </div>
        </>
      ) : null}
      <p className="text-small text-muted">Used on new films made for this channel. Films already made do not change. The same film goes to Instagram, so use a logo without the YouTube icon or a link.</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={pending}>{pending ? "Saving…" : "Save watermark"}</Button>
        {note ? <span role="status" className={good ? "text-small text-pill-positive-ink" : "text-small text-pill-negative-ink"}>{note}</span> : null}
      </div>
    </form>
  );
}
