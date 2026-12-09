"use client";

import { useActionState, useState } from "react";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";
import { saveInstagramTextAction, type IgState } from "./instagram-actions";

/** The owner's own words for the Reel. Boxes are controlled so a refused save keeps what was typed. */
export function InstagramTextForm({ videoId, title, caption, hashtags, lang }: { videoId: string; title: string; caption: string; hashtags: string; lang: string }) {
  const [t, setTitle] = useState(title);
  const [c, setCaption] = useState(caption);
  const [h, setHashtags] = useState(hashtags);
  const [state, save, pending] = useActionState<IgState, FormData>(saveInstagramTextAction, {});
  return (
    <details data-testid="instagram-edit">
      <summary className="flex min-h-11 w-fit cursor-pointer items-center text-body underline sm:min-h-9">Edit text</summary>
      <form action={save} className="flex max-w-[68ch] flex-col gap-3 pt-2">
        <input type="hidden" name="videoId" value={videoId} />
        <label className="flex flex-col gap-1 text-small">Title
          <Input name="title" lang={lang} value={t} onChange={(e) => setTitle(e.target.value)} required />
        </label>
        <label className="flex flex-col gap-1 text-small">Caption
          <textarea name="caption" lang={lang} value={c} onChange={(e) => setCaption(e.target.value)} required rows={8} className="rounded-control border border-border bg-surface p-3 text-body" />
        </label>
        <label className="flex flex-col gap-1 text-small">Hashtags
          <Input name="hashtags" lang={lang} value={h} onChange={(e) => setHashtags(e.target.value)} />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending}>Save text</Button>
          {state.message ? <p role={state.ok ? "status" : "alert"} className={`m-0 text-small ${state.ok ? "text-muted" : "text-negative"}`}>{state.message}</p> : null}
        </div>
      </form>
    </details>
  );
}
