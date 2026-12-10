"use client";

import { useActionState, useState } from "react";
import { Button } from "@/ui/primitives/button";
import { saveInstagramTextAction, type IgState } from "./instagram-actions";

const FIELD = "w-full rounded-control border border-control bg-page px-3 py-2 text-body text-text";

/** The owner's own words for the Reel. Boxes are controlled so a refused save keeps what was typed. */
export function InstagramTextForm({ videoId, title, caption, hashtags, lang }: { videoId: string; title: string; caption: string; hashtags: string; lang: string }) {
  const [t, setTitle] = useState(title);
  const [c, setCaption] = useState(caption);
  const [h, setHashtags] = useState(hashtags);
  const [state, save, pending] = useActionState<IgState, FormData>(saveInstagramTextAction, {});
  return (
    <details data-testid="instagram-edit" className="border-t border-rule pt-2.5">
      <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-control border border-control bg-page px-3 text-small font-medium text-text hover:bg-raised sm:min-h-8">Edit text</summary>
      <form action={save} className="flex flex-col gap-3 pt-3">
        <input type="hidden" name="videoId" value={videoId} />
        <label className="flex flex-col gap-1 text-small font-medium text-muted">Title
          <input name="title" lang={lang} value={t} onChange={(e) => setTitle(e.target.value)} required className={FIELD} />
        </label>
        <label className="flex flex-col gap-1 text-small font-medium text-muted">Caption
          <textarea name="caption" lang={lang} value={c} onChange={(e) => setCaption(e.target.value)} required rows={4} className={FIELD} />
        </label>
        <label className="flex flex-col gap-1 text-small font-medium text-muted">Hashtags
          <input name="hashtags" lang={lang} value={h} onChange={(e) => setHashtags(e.target.value)} className={FIELD} />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending}>Save text</Button>
          {state.message ? <p role={state.ok ? "status" : "alert"} className={`m-0 text-small ${state.ok ? "text-muted" : "text-negative"}`}>{state.message}</p> : null}
        </div>
      </form>
    </details>
  );
}
