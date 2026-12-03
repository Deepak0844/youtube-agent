"use client";

import Link from "next/link";
import { useActionState } from "react";
import { formatIst } from "@/server/core/display-format";
import type { IdeaRow } from "@/server/db/ideas";
import { cn, control, fade, focusRing } from "@/ui/lib/cn";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";
import { Label } from "@/ui/primitives/label";
import { addIdeaAction, dismissIdeaAction, type IdeaFormState } from "./actions";

const selectClass = cn("w-full rounded-control border border-control bg-surface px-4 text-body text-text disabled:opacity-50", control, fade, focusRing);
const areaClass = cn("w-full rounded-control border border-control bg-surface px-4 py-2 text-body text-text", control, fade, focusRing);

function Msg({ s }: { s: IdeaFormState }) {
  return s.error ? <p role="alert" className="m-0 text-body text-pill-negative-ink">{s.error}</p> : s.ok ? <p role="status" className="m-0 text-body text-pill-positive-ink">Done.</p> : null;
}

export function AddIdeaForm({ channels }: { channels: ReadonlyArray<{ channelId: string; title: string }> }) {
  const [state, run, pending] = useActionState<IdeaFormState, FormData>(addIdeaAction, {});
  return (
    <form action={run} className="flex min-w-0 flex-col gap-4 rounded-card border border-border bg-surface p-pad">
      <h2 className="text-title font-semibold">Add an idea</h2>
      <div className="flex flex-col gap-2">
        <Label htmlFor="idea-topic">Topic</Label>
        <Input id="idea-topic" name="topic" required minLength={8} maxLength={200} autoComplete="off" placeholder="How a hash map finds a key in one step" />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="idea-hook">Hook (optional)</Label>
        <Input id="idea-hook" name="hook" maxLength={300} autoComplete="off" />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="idea-why">Why now (optional)</Label>
        <Input id="idea-why" name="why" maxLength={400} autoComplete="off" />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="idea-sources">Sources (optional, one https link per line, up to 4)</Label>
        <textarea id="idea-sources" name="sources" rows={3} className={areaClass} />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="idea-score">Score (2 to 10)</Label>
        <Input id="idea-score" name="score" type="number" inputMode="decimal" min={2} max={10} step={0.5} defaultValue={6} />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="idea-channel">Channel (optional)</Label>
        <select id="idea-channel" name="channel" defaultValue="" className={selectClass}>
          <option value="">General (no channel)</option>
          {channels.map((c) => (
            <option key={c.channelId} value={c.channelId}>{c.title || c.channelId}</option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" loading={pending}>Add idea</Button>
        <Msg s={state} />
      </div>
    </form>
  );
}

export function IdeaCard({ idea }: { idea: IdeaRow }) {
  const [dismissState, dismiss, dismissing] = useActionState<IdeaFormState, FormData>(dismissIdeaAction, {});
  const waiting = idea.status === "proposed";
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
        <h4 className="m-0 min-w-0 break-words text-body font-semibold">{idea.topic}</h4>
        <span className="text-small text-muted">Score {idea.score}</span>
      </div>
      <p className="m-0 text-small text-muted" data-testid="idea-channel">{idea.channelId ? `Channel: ${idea.channelTitle || idea.channelId}` : "General"}</p>
      <p className="m-0 text-small text-muted">Added {formatIst(new Date(idea.createdAt))}</p>
      {idea.hook ? <p className="m-0 break-words text-body"><span className="font-medium">Hook:</span> {idea.hook}</p> : null}
      {idea.why ? <p className="m-0 break-words text-body text-muted"><span className="font-medium">Why:</span> {idea.why}</p> : null}
      {idea.sources.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-small">
          {idea.sources.map((s) => (
            <li key={s} className="min-w-0 break-all">{s}</li>
          ))}
        </ul>
      ) : null}
      {waiting ? (
        <div className="flex flex-wrap items-end gap-3">
          {/* Opens the New video form filled in. Only that form starts a film, because starting one spends money. */}
          <Button asChild><Link href={`/videos/new?idea=${idea.id}`}>Make a film</Link></Button>
          <form action={dismiss}>
            <input type="hidden" name="id" value={idea.id} />
            <Button type="submit" variant="secondary" disabled={dismissing}>Dismiss</Button>
          </form>
        </div>
      ) : (
        <p className="m-0 text-small text-muted">{idea.status === "drafted" && idea.videoId ? <a className="underline" href={`/videos/${idea.videoId}`}>Drafted: open the video</a> : "Drafting..."}</p>
      )}
      <Msg s={dismissState} />
    </div>
  );
}
