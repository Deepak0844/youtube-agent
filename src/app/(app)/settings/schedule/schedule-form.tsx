"use client";

import { useActionState } from "react";
import type { SchedulerSettings } from "@/server/core/scheduler";
import { Button } from "@/ui/primitives/button";
import { Label } from "@/ui/primitives/label";
import { saveScheduleAction, type ScheduleFormState } from "./actions";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const box = "h-5 w-5 shrink-0 accent-[var(--color-accent,currentColor)]";
const field = "h-10 w-full min-w-0 rounded-card border border-control bg-surface px-3 text-body";

function Check({ name, label, note, defaultChecked }: { name: string; label: string; note: string; defaultChecked: boolean }) {
  return (
    <label className="flex min-w-0 items-start gap-3">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className={`${box} mt-0.5`} />
      <span className="min-w-0">
        <span className="block text-body font-medium">{label}</span>
        <span className="block text-small text-muted">{note}</span>
      </span>
    </label>
  );
}

function Num({ name, label, note, value, min, max }: { name: string; label: string; note: string; value: number; min: number; max: number }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={name}>{label}</Label>
      <input id={name} name={name} type="number" inputMode="numeric" min={min} max={max} step={1} required defaultValue={value} className={field} />
      <p className="text-small text-faint">{note}</p>
    </div>
  );
}

export function ScheduleForm({ s }: { s: SchedulerSettings }) {
  const [state, action, pending] = useActionState<ScheduleFormState, FormData>(saveScheduleAction, {});
  return (
    <form action={action} className="flex flex-col gap-layout">
      <section aria-labelledby="auto-h" className="flex flex-col gap-4 rounded-card border border-border bg-surface p-pad">
        <h2 id="auto-h" className="text-title font-semibold">Automatic jobs</h2>
        <Check name="research" label="Look for new ideas when fresh ones run low" note="Adds proposed ideas only. Uses one small paid text call, and is skipped with no priced model." defaultChecked={s.research} />
        <Check name="analytics" label="Pull analytics once a day (after 09:00 IST)" note="Read only. Uses a little YouTube quota." defaultChecked={s.analytics} />
        <Check name="competitors" label="Refresh watched competitors once a day" note="Checks the channels you watch for new videos, for the Research page. Free of paid calls; uses a little YouTube quota." defaultChecked={s.competitors} />
        <Check name="weekly_review" label="Weekly review" note="Writes a short report of last week's numbers on the Analytics page. Uses one small paid text call." defaultChecked={s.weekly_review} />
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor="weekly_day">Review day</Label>
            <select id="weekly_day" name="weekly_day" defaultValue={s.weekly_day} className={field}>
              {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
          </div>
          <Num name="weekly_hour" label="Review hour (IST)" note="0 to 23." value={s.weekly_hour} min={0} max={23} />
        </div>
        <Check name="optimizer" label="Nightly optimizer" note="Suggests changes (titles, topics) on the Analytics page; you accept or dismiss them. Uses a small paid text call. Off by default." defaultChecked={s.optimizer} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Num name="optimizer_hour" label="Optimizer hour (IST)" note="0 to 23." value={s.optimizer_hour} min={0} max={23} />
        </div>
      </section>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" loading={pending}>Save schedule</Button>
        {state.error ? <p role="alert" className="text-body text-pill-negative-ink">{state.error}</p> : state.ok ? <p role="status" className="text-body text-pill-positive-ink">Saved.</p> : null}
      </div>
    </form>
  );
}
