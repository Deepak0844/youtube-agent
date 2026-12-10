"use client";

import { useActionState, useRef, useState } from "react";
import type { UploadDetails } from "@/server/core/upload-details";
import { Button } from "@/ui/primitives/button";
import { cn } from "@/ui/lib/cn";
import { saveDetailsAction, type DetailsState } from "./details-actions";

const FIELD = "w-full rounded-control border border-control bg-page px-3 py-2 text-body";

function YesNo({ name, label, hint, value }: { name: string; label: string; hint: string; value: boolean }) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
      <legend className="p-0 text-body font-medium">{label}</legend>
      <p className="m-0 text-small text-muted">{hint}</p>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2 text-body"><input type="radio" name={name} value="no" defaultChecked={!value} /> No</label>
        <label className="flex items-center gap-2 text-body"><input type="radio" name={name} value="yes" defaultChecked={value} /> Yes</label>
      </div>
    </fieldset>
  );
}

/** Upload details: title, description, tags, category, language, made for kids, synthetic content. Saving never uploads anything. */
export function UploadDetailsForm({ videoId, details, saved, channelTitle, chapterLines = null, pickedTitle }: { videoId: string; details: UploadDetails; saved: boolean; channelTitle: string | null; chapterLines?: string | null; pickedTitle?: { text: string; seq: number } | null }) {
  const [state, run, pending] = useActionState<DetailsState, FormData>(saveDetailsAction, {});
  const [title, setTitle] = useState(details.title);
  const [lastPick, setLastPick] = useState(0);
  if (pickedTitle && pickedTitle.seq !== lastPick) {
    setLastPick(pickedTitle.seq);
    setTitle(pickedTitle.text);
  }
  const description = useRef<HTMLTextAreaElement>(null);
  // Adds the chapter lines once, at the end. The owner still reads, edits and saves the description: nothing changes by itself.
  const addChapters = () => {
    const el = description.current;
    if (!el || !chapterLines || el.value.includes(chapterLines)) return;
    el.value = `${el.value.trimEnd()}${el.value.trim() === "" ? "" : "\n\n"}${chapterLines}`;
  };
  return (
    <form action={run} data-testid="details-form" className="flex min-w-0 flex-col gap-3">
      <input type="hidden" name="videoId" value={videoId} />
      <label className="flex flex-col gap-1 text-small font-medium text-muted">
        Title
        <input name="title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} className={cn(FIELD, "text-text")} required />
      </label>
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`desc-${videoId}`} className="text-small font-medium text-muted">Description</label>
          {chapterLines ? (
            <button type="button" onClick={addChapters} className="cursor-pointer border-0 bg-transparent p-0 text-small font-medium text-text hover:underline">+ Add chapters</button>
          ) : null}
        </div>
        <textarea id={`desc-${videoId}`} ref={description} name="description" defaultValue={details.description} rows={3} className={cn(FIELD, "text-text")} />
      </div>
      {chapterLines ? (
        <pre data-testid="chapter-lines" className="m-0 max-w-[68ch] whitespace-pre-wrap rounded-control border border-border bg-ground/60 p-2.5 text-small text-muted [overflow-wrap:anywhere]">{chapterLines}</pre>
      ) : null}
      <label className="flex flex-col gap-1 text-small font-medium text-muted">
        Tags
        <input name="tags" defaultValue={details.tags.join(", ")} className={cn(FIELD, "text-text")} />
      </label>
      <details className="rounded-control border border-border bg-ground/40 px-3 py-2">
        <summary className="cursor-pointer text-small font-medium text-muted">Channel &amp; compliance settings (category {details.category_id}, {details.language})</summary>
        <div className="flex flex-col gap-3 pt-3">
          <p className="m-0 text-small text-muted">
            {saved ? "Saved details." : "Not saved yet: these are suggestions."} {channelTitle ? `Defaults come from "${channelTitle}".` : "No channel chosen yet; using general defaults."}
          </p>
          <div className="flex flex-wrap gap-4">
            <label className="flex flex-col gap-1 text-body">Category number (27 = Education)
              <input name="category_id" type="number" min={1} max={99} defaultValue={details.category_id} className="w-28 rounded-control border border-control bg-ground px-3 py-2 text-body" required />
            </label>
            <label className="flex flex-col gap-1 text-body">Language code
              <input name="language" defaultValue={details.language} maxLength={12} className="w-28 rounded-control border border-control bg-ground px-3 py-2 text-body" required />
            </label>
          </div>
          <YesNo name="made_for_kids" label="Is this video made for kids?" hint="Your choice, shown every time. It starts from the channel setting (No unless the channel says yes)." value={details.made_for_kids} />
          <YesNo name="synthetic_content" label="Does it show altered or synthetic content that looks real?" hint="YouTube asks this. It starts from the channel default." value={details.synthetic_content} />
        </div>
      </details>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" loading={pending}>Save details</Button>
        {state.message ? <p role={state.ok ? "status" : "alert"} className={state.ok ? "m-0 text-body text-pill-positive-ink" : "m-0 text-body text-pill-negative-ink"}>{state.message}</p> : null}
      </div>
    </form>
  );
}
