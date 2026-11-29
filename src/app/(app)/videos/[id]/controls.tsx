"use client";

import { useActionState, useState } from "react";
import { Button } from "@/ui/primitives/button";
import { forceRerunStageAction, rerunStageAction, saveTsxToLibraryAction, type RerunState } from "./actions";

/** "Run again" for one failed or cancelled step, with the time and cost stated before the click. */
export function RerunForm({ videoId, stage, label, estimate, costNote }: { videoId: string; stage: string; label: string; estimate: string; costNote: string }) {
  const [state, run, pending] = useActionState<RerunState, FormData>(rerunStageAction, {});
  return (
    <form action={run} className="flex min-w-0 flex-col gap-2">
      <input type="hidden" name="videoId" value={videoId} />
      <input type="hidden" name="stage" value={stage} />
      <p className="m-0 text-small text-muted">Takes {estimate}. {costNote}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" loading={pending} aria-label={`Run ${label} again`}>Run {label} again</Button>
        {state.message ? <p role={state.ok ? "status" : "alert"} className={state.ok ? "m-0 text-body text-pill-positive-ink" : "m-0 text-body text-pill-negative-ink"}>{state.message}</p> : null}
      </div>
    </form>
  );
}

/** "Re-run this step" for a finished free step. A tick is needed so a stray click cannot start it. */
export function ForceRerunForm({ videoId, stage, label, hint, changed }: { videoId: string; stage: string; label: string; hint?: string; changed?: boolean }) {
  const [state, run, pending] = useActionState<RerunState, FormData>(forceRerunStageAction, {});
  const [sure, setSure] = useState(false);
  return (
    <form action={run} className="flex min-w-0 flex-col gap-2">
      <input type="hidden" name="videoId" value={videoId} />
      <input type="hidden" name="stage" value={stage} />
      <p className="m-0 text-small text-muted">Runs it again from the same inputs (free, local). {hint ?? "Later steps run again too."}</p>
      {changed ? <p data-testid="voice-changed" className="m-0 text-small text-pill-negative-ink">The narration voice setting changed. Re-run narration to use it.</p> : null}
      <label className="flex items-center gap-2 text-small"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> Yes, run {label} again</label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" disabled={pending || !sure} aria-label={`Re-run ${label}`}>Re-run this step</Button>
        {state.message ? <p role={state.ok ? "status" : "alert"} className={state.ok ? "m-0 text-body text-pill-positive-ink" : "m-0 text-body text-pill-negative-ink"}>{state.message}</p> : null}
      </div>
    </form>
  );
}

/** Owner approval to keep a custom animation. Shows the file's short hash so the approval is for exactly this file. */
export function SaveToLibraryForm({ videoId, hash, approved }: { videoId: string; hash: string; approved: boolean }) {
  const [state, run, pending] = useActionState<RerunState, FormData>(saveTsxToLibraryAction, {});
  return (
    <form action={run} data-testid="save-to-library" className="flex min-w-0 flex-col gap-2 rounded-card border border-border bg-surface p-pad">
      <input type="hidden" name="videoId" value={videoId} />
      <input type="hidden" name="seenHash" value={hash} />
      <p className="m-0 text-body text-muted">Nothing is kept unless you say so. Animation file {hash.slice(0, 8)}.</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" disabled={pending || approved}>{approved ? "Approved to save" : "Save this animation to my library"}</Button>
        {state.message ? <p role={state.ok ? "status" : "alert"} className={state.ok ? "m-0 text-body text-pill-positive-ink" : "m-0 text-body text-pill-negative-ink"}>{state.message}</p> : null}
      </div>
    </form>
  );
}
