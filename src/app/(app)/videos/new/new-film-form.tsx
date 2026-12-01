"use client";

import { useActionState, startTransition, useState } from "react";
import { FILM_LANGUAGES, FILM_LENGTHS, FILM_PACES, FILM_SIZES, FILM_STYLES, NOTES_MAX, TOPIC_MAX } from "@/server/core/film-form";
import { cn, control, fade, focusRing } from "@/ui/lib/cn";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";
import { Label } from "@/ui/primitives/label";
import type { FilmPrefill } from "@/server/db/ideas";
import { startFilmAction, type NewFilmState } from "./actions";

const selectClass = cn("w-full rounded-control border border-control bg-surface px-4 text-body text-text", control, fade, focusRing);
const areaClass = cn("w-full rounded-control border border-control bg-surface px-4 py-2 text-body text-text", control, fade, focusRing);

/** `prefill` fills the form in when it was opened from Ideas or a series (`from` says which); nothing starts until Start film is pressed. */
export function NewFilmForm({ requestId, limitInr, channels, prefill = null, from = {}, threeDProblem = null }: { /** Why 3D cannot be chosen now, or null. */ threeDProblem?: string | null; requestId: string; limitInr: number; channels: ReadonlyArray<{ channelId: string; title: string }>; prefill?: FilmPrefill | null; from?: Record<string, string> }) {
  const [state, run, pending] = useActionState<NewFilmState, FormData>(startFilmAction, {});
  const [style, setStyle] = useState<string>(FILM_STYLES[0].id);
  const three = style === "blender-3d";
  // Submitted by hand: a form `action` is cleared when it returns, and a refusal must not wipe the topic and notes.
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => run(data));
  };
  return (
    <form onSubmit={submit} className="grid min-w-0 gap-4 rounded-card border border-border bg-surface p-pad md:grid-cols-2 xl:grid-cols-3">
      <input type="hidden" name="requestId" value={requestId} />
      {Object.entries(from).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className="flex flex-col gap-2 md:col-span-2 xl:col-span-3">
        <Label htmlFor="film-topic">Topic</Label>
        <Input id="film-topic" name="topic" defaultValue={prefill?.topic} required maxLength={TOPIC_MAX} autoComplete="off" placeholder="How a microwave heats food" />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-style">Style</Label>
        <select id="film-style" name="style" value={style} onChange={(e) => setStyle(e.target.value)} aria-describedby={three || threeDProblem ? "film-style-note" : undefined} className={selectClass}>
          {FILM_STYLES.map((s) => <option key={s.id} value={s.id} disabled={s.id === "blender-3d" && threeDProblem !== null}>{s.label}{s.id === "blender-3d" && threeDProblem !== null ? " (not available now)" : ""}</option>)}
        </select>
        {threeDProblem !== null ? <p id="film-style-note" data-testid="film-3d-problem" className="m-0 text-small text-muted [overflow-wrap:anywhere]">{threeDProblem}</p> : null}
        {three && threeDProblem === null ? <p id="film-style-note" data-testid="film-3d-note" className="m-0 text-small text-muted">Stops for you at the plan and at test pictures. Rendering takes about 45 to 80 minutes on this Mac.</p> : null}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-size">Shape</Label>
        <select id="film-size" name="size" defaultValue={FILM_SIZES[0].id} className={selectClass}>
          {FILM_SIZES.filter((s) => !three || s.id === "1080x1920").map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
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
        <select id="film-lang" name="lang" defaultValue={prefill?.lang ?? "en"} className={selectClass}>
          {FILM_LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-pace">Voice pace</Label>
        <select id="film-pace" name="pace" defaultValue="" className={selectClass}>
          <option value="">Normal</option>
          {FILM_PACES.map((p) => <option key={p} value={p}>{p}% slower</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-channel">Channel (optional)</Label>
        <select id="film-channel" name="channel" defaultValue={channels.some((c) => c.channelId === prefill?.channelId) ? prefill!.channelId! : ""} className={selectClass}>
          <option value="">Choose later</option>
          {channels.map((c) => <option key={c.channelId} value={c.channelId}>{c.title || c.channelId}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-2 md:col-span-2 xl:col-span-3">
        <Label htmlFor="film-notes">Notes for the director (optional)</Label>
        <textarea id="film-notes" name="notes" defaultValue={prefill?.notes} rows={4} maxLength={NOTES_MAX} className={areaClass} />
      </div>
      <p data-testid="film-cost" className="m-0 max-w-prose text-body text-muted md:col-span-2 xl:col-span-3">
        Research starts when you press Start film, and uses your Claude subscription. It then stops for you to approve the plan before anything is drawn. Claude stops at about ₹{limitInr} for this film; its last reply can go over. A paid voice is counted separately.
      </p>
      <div className="flex flex-wrap items-center gap-4 md:col-span-2 xl:col-span-3">
        <Button type="submit" loading={pending}>Start film</Button>
        {state.error ? <p role="alert" className="m-0 text-body text-pill-negative-ink [overflow-wrap:anywhere]">{state.error}</p> : null}
      </div>
    </form>
  );
}
