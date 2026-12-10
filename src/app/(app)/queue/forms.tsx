"use client";

import { SuggestedTimes } from "@/app/(app)/_shell/suggested-times";
import type { PostingTimes } from "@/server/core/posting-times";
import { useActionState, useRef, useState } from "react";
import { Button, type ButtonProps } from "@/ui/primitives/button";
import { Label } from "@/ui/primitives/label";
import { Pop } from "@/ui/primitives/pop";
import { cn } from "@/ui/lib/cn";
import { approveGateAction, cancelVideoAction, checkOnYoutubeAction, continueUploadAction, editOutlineAction, retryUploadAction, savePublishChoiceAction, requeueUploadAction, resetBreakerAction, resolveDecisionAction, sendBackAction, type QueueState } from "./actions";

type Act = (prev: QueueState, form: FormData) => Promise<QueueState>;

function Result({ state }: { state: QueueState }) {
  if (!state.message) return <p role="status" className="sr-only" />;
  return (
    <p role={state.ok ? "status" : "alert"} className={state.ok ? "text-body text-pill-positive-ink" : "text-body text-pill-negative-ink"}>
      {state.message}
    </p>
  );
}

/** One button in a form of its own: hidden fields carry exactly what the page rendered. */
function OneButton({ action, fields, label, variant, ariaLabel }: { action: Act; fields: Record<string, string>; label: string; variant?: ButtonProps["variant"]; ariaLabel?: string }) {
  const [state, run, pending] = useActionState<QueueState, FormData>(action, {});
  return (
    <form action={run} className="flex flex-wrap items-center gap-3">
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Button type="submit" variant={variant} loading={pending} aria-label={ariaLabel}>
        {label}
      </Button>
      <Result state={state} />
    </form>
  );
}

export interface GateFields {
  videoId: string;
  gate: string;
  seenHash: string;
  seenVersions: string;
}

export function GateForms({ fields, approveLabel, canApprove, topic, captionsTick = false, pop = false, canSendBack = true, children }: { fields: GateFields; approveLabel: string; canApprove: boolean; topic: string; captionsTick?: boolean; pop?: boolean; canSendBack?: boolean; children?: React.ReactNode }) {
  const [approved, approve, approving] = useActionState<QueueState, FormData>(approveGateAction, {});
  const [sent, send, sending] = useActionState<QueueState, FormData>(sendBackAction, {});
  // What the owner was looking at when this card first rendered. A refresh that brings new content never swaps the hash the
  // buttons post: the buttons stay off until the owner says they reviewed the new version.
  const [seen, setSeen] = useState(fields);
  const changed = seen.seenHash !== fields.seenHash || seen.seenVersions !== fields.seenVersions;
  const hidden = Object.entries(seen).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);
  const id = `note-${fields.videoId}-${fields.gate}`;
  const sendForm = children ? (
    <form action={send} className="mt-auto flex min-w-0 flex-col gap-2 border-t border-rule pt-4">
      {hidden}
      <Label htmlFor={id} className="sr-only">Send back with a note</Label>
      <div className="flex flex-wrap items-center gap-2">
        <textarea
          id={id}
          name="note"
          rows={1}
          minLength={3}
          maxLength={1000}
          required
          placeholder="Director note — what should change? (3 to 1000 characters)"
          className="min-h-10 min-w-0 flex-1 resize-y rounded-control border border-control bg-page px-3 py-2 text-body text-text placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
        />
        <Button type="submit" variant="secondary" disabled={sending || changed} aria-label={`Send back: ${topic}`}>
          Send back
        </Button>
      </div>
      <Result state={sent} />
    </form>
  ) : (
    <form action={send} className="flex max-w-[60ch] flex-col gap-2">
      {hidden}
      <Label htmlFor={id}>Send back with a note</Label>
      <textarea
        id={id}
        name="note"
        rows={2}
        minLength={3}
        maxLength={1000}
        required
        placeholder="What should change? (3 to 1000 characters)"
        className="min-h-20 w-full rounded-card border border-control bg-surface p-3 text-body text-text placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" disabled={sending || changed} aria-label={`Send back: ${topic}`}>
          Send back
        </Button>
        <Result state={sent} />
      </div>
    </form>
  );
  return (
    <div className={pop && !children ? "flex min-w-0 flex-wrap items-center gap-3" : children ? "flex min-w-0 flex-1 flex-col gap-4" : "flex flex-col gap-4"}>
      {changed ? (
        <div role="alert" data-testid="changed-notice" className="flex max-w-[68ch] flex-col gap-3 rounded-card bg-pill-warning-bg p-4 text-body text-pill-warning-ink">
          <p className="m-0">This changed while you had it open. What you see above is the new version. Review it again before you decide.</p>
          <div>
            <Button type="button" variant="secondary" onClick={() => setSeen(fields)}>
              I reviewed the new version
            </Button>
          </div>
        </div>
      ) : null}
      <form action={approve} className="flex flex-wrap items-center gap-3">
        {hidden}
        {captionsTick ? (
          <label className="flex min-h-11 items-center gap-3 text-body">
            <input type="checkbox" name="captionsChecked" required className="size-5 accent-[var(--text)]" />
            I checked the captions
          </label>
        ) : null}
        <Button type="submit" disabled={approving || !canApprove || changed} aria-label={`${approveLabel}: ${topic}`}>
          {approveLabel}
        </Button>
        <Result state={approved} />
      </form>
      {children}
      {!canSendBack ? null : pop ? <Pop label="Ask for changes">{sendForm}</Pop> : sendForm}
    </div>
  );
}

export function CancelForm({ videoId, topic }: { videoId: string; topic: string }) {
  return <OneButton action={cancelVideoAction} fields={{ videoId }} label="Cancel video" variant="ghost" ariaLabel={`Cancel video: ${topic}`} />;
}

export function BreakerForm({ stage }: { stage: string }) {
  return <OneButton action={resetBreakerAction} fields={{ stage }} label="Release" variant="secondary" ariaLabel={`Release the ${stage} step`} />;
}

export function RequeueForm({ uploadId, topic }: { uploadId: string; topic: string }) {
  return <OneButton action={requeueUploadAction} fields={{ uploadId }} label="Send again" variant="secondary" ariaLabel={`Send again: ${topic}`} />;
}

export interface DecisionFields {
  stageRunId: string;
  seenMaxMicroUsd: string;
  seenReason: string;
}

/** One choice = one form. The two that release or count money carry a required "I checked billing" box. */
export function DecisionForm({ fields, choice, label, hint, variant, needsCheck }: { fields: DecisionFields; choice: string; label: string; hint: string; variant: ButtonProps["variant"]; needsCheck: boolean }) {
  const [state, run, pending] = useActionState<QueueState, FormData>(resolveDecisionAction, {});
  const id = `chk-${fields.stageRunId}-${choice}`;
  return (
    <form action={run} className="flex flex-col gap-2 rounded-card border border-border bg-ground/60 p-4">
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <input type="hidden" name="choice" value={choice} />
      <p className="m-0 text-body text-muted">{hint}</p>
      {needsCheck ? (
        <label htmlFor={id} className="flex min-h-11 items-center gap-3 text-body">
          <input id={id} type="checkbox" name="checked" required className="size-5 accent-[var(--text)]" />
          I checked the provider&apos;s billing page
        </label>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant={variant} loading={pending}>
          {label}
        </Button>
        <Result state={state} />
      </div>
    </form>
  );
}

export function CheckOnYoutubeForm({ uploadId, topic }: { uploadId: string; topic: string }) {
  return <OneButton action={checkOnYoutubeAction} fields={{ uploadId }} label="Check on YouTube" variant="secondary" ariaLabel={`Check on YouTube: ${topic}`} />;
}

export function ContinueUploadForm({ uploadId, topic }: { uploadId: string; topic: string }) {
  return <OneButton action={continueUploadAction} fields={{ uploadId }} label="Continue upload" variant="primary" ariaLabel={`Continue upload: ${topic}`} />;
}

export function RetryUploadForm({ uploadId, topic }: { uploadId: string; topic: string }) {
  return <OneButton action={retryUploadAction} fields={{ uploadId }} label="Send again" variant="secondary" ariaLabel={`Send this upload again: ${topic}`} />;
}

const FIELD = "rounded-control border border-control bg-ground px-3 py-2 text-body";

/**
 * Where and how it goes live. Saving is not approving: it makes a new version of the details, so an earlier approval no longer
 * counts. Times are typed in India time (IST). Public is greyed out unless the channel and the global switches allow it, and
 * needs the word "public" typed.
 */
export function PublishChoiceForm({ videoId, visibility, publishAtIst, channelId, channels, publicOpen, times }: {
  videoId: string; visibility: string; publishAtIst: string; channelId: string;
  channels: Array<{ channelId: string; title: string; allowPublic: boolean }>; publicOpen: boolean; times: PostingTimes | null;
}) {
  const [state, run, pending] = useActionState<QueueState, FormData>(savePublishChoiceAction, {});
  const normal = (v: string) => (v === "unlisted" || v === "public" ? v : "private");
  const [vis, setVis] = useState(normal(visibility));
  const [ch, setCh] = useState(channelId);
  const form = useRef<HTMLFormElement>(null);
  const goLive = useRef<HTMLInputElement>(null);
  // What is shown is what is saved: when the saved choice changes (this save, or another tab) the boxes follow it.
  const [seen, setSeen] = useState({ channelId, visibility });
  if (seen.channelId !== channelId || seen.visibility !== visibility) {
    setSeen({ channelId, visibility });
    setCh(channelId);
    setVis(normal(visibility));
  }
  // A pick is saved at once, so the strip, the confirm text and the upload all say the same channel. Public is not saved until the word is typed.
  const autosave = (nextVis: string) => { if (nextVis !== "public") form.current?.requestSubmit(); };
  const chan = channels.find((c) => c.channelId === ch);
  const publicOk = publicOpen && chan?.allowPublic === true;
  return (
    <form ref={form} action={run} data-testid="publish-choice" className="flex min-w-0 flex-col gap-2.5">
      <input type="hidden" name="videoId" value={videoId} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-[9.5rem] flex-1 flex-col gap-1 text-small font-medium text-muted">
          Channel
          <select name="channelId" value={ch} onChange={(e) => { setCh(e.target.value); autosave(vis); }} className={cn(FIELD, "text-text")} required>
            {ch === "" || !chan ? <option value="">Choose a channel</option> : null}
            {channels.map((c) => <option key={c.channelId} value={c.channelId}>{c.title || c.channelId}</option>)}
          </select>
        </label>

        <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
          <legend className="p-0 text-small font-medium text-muted">Visibility</legend>
          <div className="inline-flex min-h-9 items-center gap-1 rounded-control border border-control bg-ground p-0.5">
            {([["private", "Private"], ["unlisted", "Unlisted"], ["public", "Public"]] as const).map(([val, label]) => {
              const disabled = val === "public" && !publicOk;
              return (
                <label
                  key={val}
                  title={disabled ? "Switch on Allow public in channel and safety settings first" : undefined}
                  className={cn(
                    "inline-flex min-h-8 cursor-pointer items-center rounded-[4px] px-2.5 text-small",
                    vis === val ? "bg-surface font-medium text-text" : "text-muted hover:text-text",
                    disabled && "cursor-not-allowed opacity-50",
                  )}
                >
                  <input
                    type="radio"
                    name="visibility"
                    value={val}
                    disabled={disabled}
                    checked={vis === val}
                    onChange={() => {
                      setVis(val);
                      autosave(val);
                    }}
                    className="sr-only"
                  />
                  {label}
                </label>
              );
            })}
          </div>
        </fieldset>

        <label className="flex min-w-[11rem] flex-1 flex-col gap-1 text-small font-medium text-muted">
          Schedule (IST)
          <input ref={goLive} name="publishAtIst" type="datetime-local" defaultValue={publishAtIst} disabled={vis !== "private"} onChange={() => autosave(vis)} className={cn(FIELD, "text-text disabled:opacity-50")} />
        </label>

        <Button type="submit" variant="secondary" loading={pending}>Save choices</Button>
      </div>

      {vis === "public" ? (
        <label className="flex flex-wrap items-center gap-2 text-small text-muted">
          <span>Type <strong className="text-text">public</strong> to confirm:</span>
          <input name="typed" autoComplete="off" required pattern="[Pp][Uu][Bb][Ll][Ii][Cc]" placeholder="public" className={cn(FIELD, "w-32 text-text")} />
        </label>
      ) : null}
      {channels.length === 0 ? <p className="m-0 text-small text-muted">No connected channel yet. Connect one in Settings, Channels.</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SuggestedTimes times={times} disabled={vis !== "private"} onPick={(v) => { if (goLive.current) { goLive.current.value = v; autosave(vis); } }} />
        <Result state={state} />
      </div>
    </form>
  );
}

/**
 * Long videos, outline gate: change chapter titles, one-liners and seconds, then save. Saving makes a NEW outline (any earlier
 * approval no longer counts); the owner reads it again and approves. Nothing is spent. `key` on the form resets the boxes when a
 * new version arrives.
 */
export function OutlineEditForm({ fields, chapters }: { fields: Omit<GateFields, "gate">; chapters: Array<{ title: string; line: string; targetS: number }> }) {
  const [state, run, pending] = useActionState<QueueState, FormData>(editOutlineAction, {});
  return (
    <form key={fields.seenHash} action={run} data-testid="outline-edit" className="flex min-w-0 max-w-[68ch] flex-col gap-4">
      <input type="hidden" name="videoId" value={fields.videoId} />
      <input type="hidden" name="seenHash" value={fields.seenHash} />
      <input type="hidden" name="seenVersions" value={fields.seenVersions} />
      <input type="hidden" name="chapter_count" value={chapters.length} />
      <h4 className="m-0 text-small font-medium text-muted">Edit the chapters</h4>
      {chapters.map((c, i) => (
        <fieldset key={i} className="m-0 flex min-w-0 flex-col gap-2 rounded-card bg-raised p-3 border-0">
          <legend className="px-0 text-small font-medium text-muted">Chapter {i + 1}</legend>
          <label className="flex flex-col gap-1 text-body">Title
            <input name={`title_${i}`} defaultValue={c.title} required maxLength={80} className={FIELD} />
          </label>
          <label className="flex flex-col gap-1 text-body">One line
            <input name={`line_${i}`} defaultValue={c.line} required maxLength={200} className={FIELD} />
          </label>
          <label className="flex flex-col gap-1 text-body">Seconds of narration
            <input name={`seconds_${i}`} type="number" inputMode="numeric" min={20} step={1} defaultValue={c.targetS} required className={FIELD} />
          </label>
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" loading={pending}>Save the edited outline</Button>
        <Result state={state} />
      </div>
    </form>
  );
}
