"use client";

import { useActionState } from "react";
import { formatIst } from "@/server/core/display-format";
import type { PostingTimes } from "@/server/core/posting-times";
import { Button } from "@/ui/primitives/button";
import { refreshTimesAction, type ScheduleFormState } from "./actions";

const field = "h-10 w-full min-w-0 rounded-card border border-control bg-surface px-3 text-body";

export function TimesCard({ words, times }: { words: string[]; times: PostingTimes | null }) {
  const [state, action, pending] = useActionState<ScheduleFormState, FormData>(refreshTimesAction, {});
  return (
    <form action={action} data-testid="posting-times" className="flex min-w-0 flex-col gap-3 rounded-card border border-border bg-surface p-pad">
      <h2 className="m-0 text-title font-semibold">Posting times</h2>
      <p className="m-0 text-small text-muted">The app looks at when the channels you watch, and similar Shorts, were posted, then suggests times where you schedule. Leave the boxes empty and it picks the search words itself. Free; uses a little YouTube quota.</p>
      {[0, 1, 2].map((i) => (
        <input key={i} name={`word${i + 1}`} aria-label={`Search word ${i + 1} (optional)`} placeholder="Optional" defaultValue={words[i] ?? ""} maxLength={80} className={field} />
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" loading={pending}>Refresh times</Button>
        {state.error ? <span role="alert" className="text-small text-negative">{state.error}</span> : null}
      </div>
      {times ? (
        <p className="m-0 text-small text-muted">
          Checked {times.checked} Shorts on {formatIst(new Date(times.refreshedAt))}.{times.blocks.length === 0 ? " Not enough data yet. Watch more channels or type broader words." : ""}{times.words?.length ? ` Searched: ${times.words.join(", ")}.` : ""}
        </p>
      ) : null}
    </form>
  );
}
