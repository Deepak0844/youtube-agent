"use client";

import { useActionState, startTransition } from "react";
import { FILM_LANGUAGES, FILM_LENGTHS, FILM_SIZES, NOTES_MAX, TOPIC_MAX } from "@/server/core/film-form";
import { cn, control, fade, focusRing } from "@/ui/lib/cn";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";
import { Label } from "@/ui/primitives/label";
import { startFilmAction, type NewFilmState } from "./actions";

const selectClass = cn("w-full rounded-control border border-control bg-surface px-4 text-body text-text", control, fade, focusRing);
const areaClass = cn("w-full rounded-control border border-control bg-surface px-4 py-2 text-body text-text", control, fade, focusRing);

export function NewFilmForm({ requestId, limitInr, channels }: { requestId: string; limitInr: number; channels: ReadonlyArray<{ channelId: string; title: string }> }) {
  const [state, run, pending] = useActionState<NewFilmState, FormData>(startFilmAction, {});
  // Submitted by hand: a form `action` is cleared when it returns, and a refusal must not wipe the topic and notes.
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => run(data));
  };
  return (
    <form onSubmit={submit} className="grid min-w-0 gap-4 rounded-card border border-border bg-surface p-pad md:grid-cols-2 xl:grid-cols-4">
      <input type="hidden" name="requestId" value={requestId} />
      <div className="flex flex-col gap-2 md:col-span-2 xl:col-span-4">
        <Label htmlFor="film-topic">Topic</Label>
        <Input id="film-topic" name="topic" required maxLength={TOPIC_MAX} autoComplete="off" placeholder="How a microwave heats food" />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-size">Shape</Label>
        <select id="film-size" name="size" defaultValue={FILM_SIZES[0].id} className={selectClass}>
          {FILM_SIZES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-length">Length</Label>
        <select id="film-length" name="length" defaultValue={FILM_LENGTHS[0].id} className={selectClass}>
          {FILM_LENGTHS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-lang">Narration language</Label>
        <select id="film-lang" name="lang" defaultValue="en" className={selectClass}>
          {FILM_LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-channel">Channel (optional)</Label>
        <select id="film-channel" name="channel" defaultValue="" className={selectClass}>
          <option value="">Choose later</option>
          {channels.map((c) => <option key={c.channelId} value={c.channelId}>{c.title || c.channelId}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-2 md:col-span-2 xl:col-span-4">
        <Label htmlFor="film-notes">Notes for the director (optional)</Label>
        <textarea id="film-notes" name="notes" rows={4} maxLength={NOTES_MAX} className={areaClass} />
      </div>
      <p data-testid="film-cost" className="m-0 max-w-prose text-body text-muted md:col-span-2 xl:col-span-4">
        Research starts when you press Start film, and uses your Claude subscription. It then stops for you to approve the plan before anything is drawn. Claude stops at about ₹{limitInr} for this film; its last reply can go over. A paid voice is counted separately. The style is Isometric Infographic.
      </p>
      <div className="flex flex-wrap items-center gap-4 md:col-span-2 xl:col-span-4">
        <Button type="submit" loading={pending}>Start film</Button>
        {state.error ? <p role="alert" className="m-0 text-body text-pill-negative-ink [overflow-wrap:anywhere]">{state.error}</p> : null}
      </div>
    </form>
  );
}
