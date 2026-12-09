"use client";

import { useActionState, useState } from "react";
import { Button } from "@/ui/primitives/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/ui/primitives/dialog";
import { Input } from "@/ui/primitives/input";
import { Label } from "@/ui/primitives/label";
import { cn, control, fade, focusRing } from "@/ui/lib/cn";
import { addIdeaAction, setChannelTypeAction, type IdeaFormState } from "./actions";
import { researchNowAction, type ResearchNowState } from "./research-actions";

export const selectClass = cn("min-w-0 rounded-control border border-control bg-surface px-3 text-body text-text disabled:opacity-50", control, fade, focusRing);
type Channels = ReadonlyArray<{ channelId: string; title: string }>;

function AddIdea({ channels, picked }: { channels: Channels; picked: string }) {
  const [state, run, pending] = useActionState<IdeaFormState, FormData>(addIdeaAction, {});
  return (
    <Dialog>
      <DialogTrigger asChild><Button variant="secondary">Add my own</Button></DialogTrigger>
      <DialogContent>
        <DialogTitle>Add my own idea</DialogTitle>
        <DialogDescription>The app looks the topic up on YouTube and scores it, using one of today&apos;s searches.</DialogDescription>
        <form action={run} className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor="idea-topic">Topic</Label>
            <Input id="idea-topic" name="topic" required minLength={8} maxLength={200} autoComplete="off" placeholder="Why a ship made of steel floats" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="idea-hook">Opening line (optional)</Label>
            <Input id="idea-hook" name="hook" maxLength={300} autoComplete="off" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="idea-channel">For channel</Label>
            <select id="idea-channel" name="channel" defaultValue={channels.some((c) => c.channelId === picked) ? picked : ""} className={selectClass}>
              <option value="">General (no channel)</option>
              {channels.map((c) => <option key={c.channelId} value={c.channelId}>{c.title || c.channelId}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" loading={pending}>Check and add</Button>
            {state.error ? <p role="alert" className="m-0 text-body text-pill-negative-ink">{state.error}</p> : state.ok ? <p role="status" className="m-0 text-body text-pill-positive-ink">Added.</p> : null}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** `picked` is a channel id, "none" (general ideas) or "" (all). Research runs for the picked channel, else every channel that needs ideas. */
export function HeaderActions({ channels, picked, cost }: { channels: Channels; picked: string; cost: string }) {
  const [state, run, pending] = useActionState<ResearchNowState, FormData>((_prev, form) => researchNowAction(form), {});
  const channel = channels.some((c) => c.channelId === picked) ? picked : "";
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <AddIdea channels={channels} picked={picked} />
        <form action={run}>
          <input type="hidden" name="channel" value={channel} />
          <Button type="submit" loading={pending} title={`Two capped model calls per channel, up to ${cost}`}>{pending ? "Researching…" : "Find new ideas"}</Button>
        </form>
      </div>
      {pending ? <p role="status" className="m-0 text-small text-muted">Searching YouTube and the web, then writing ideas. This can take a few minutes.</p> : null}
      {state.message ? <p role="status" data-testid="research-note" className={cn("m-0 max-w-prose text-small", state.ok ? "text-pill-positive-ink" : "text-pill-negative-ink")}>{state.message}</p> : null}
    </div>
  );
}

/** The type research found for a channel; the owner's own choice is never overwritten. */
export function ChannelType({ row, type }: { row: string; type: string }) {
  const [editing, setEditing] = useState(false);
  const [state, run, pending] = useActionState<IdeaFormState, FormData>(async (prev, form) => {
    const r = await setChannelTypeAction(prev, form);
    if (r.ok) setEditing(false);
    return r;
  }, {});
  if (!editing) {
    return (
      <p className="m-0 text-small text-muted">
        Channel type: <span className="font-medium text-text">{type || "not found yet"}</span>{" "}
        <button type="button" className={cn("underline", focusRing)} onClick={() => setEditing(true)}>Change type</button>
      </p>
    );
  }
  return (
    <form action={run} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="row" value={row} />
      <div className="flex flex-col gap-1">
        <Label htmlFor="channel-type">Channel type</Label>
        <Input id="channel-type" name="type" list="channel-types" required maxLength={40} defaultValue={type} autoComplete="off" />
        <datalist id="channel-types"><option value="Explainer" /><option value="Kids" /><option value="News" /></datalist>
      </div>
      <Button type="submit" variant="secondary" loading={pending}>Save type</Button>
      <Button type="button" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
      {state.error ? <p role="alert" className="m-0 text-small text-pill-negative-ink">{state.error}</p> : null}
    </form>
  );
}
