"use client";

import { startTransition, useActionState } from "react";
import { Button } from "@/ui/primitives/button";
import { saveChannelSettingsAction, type ChannelSettingsState } from "./actions";

/** The channel's safety form: shows "Saving…" while it saves, then "Saved." or the reason it was refused. */
export function ChannelSettingsForm({ children }: { children: React.ReactNode }) {
  const [state, run, pending] = useActionState<ChannelSettingsState, FormData>(saveChannelSettingsAction, {});
  // Submitted by hand: a form `action` is cleared when it returns, and a refusal must not wipe what was chosen.
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => run(data));
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4 pt-2">
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={pending}>{pending ? "Saving…" : "Save channel settings"}</Button>
        {state.message && !pending ? (
          <span role="status" className={state.ok ? "text-small text-pill-positive-ink" : "text-small text-pill-negative-ink"}>{state.message}</span>
        ) : null}
      </div>
    </form>
  );
}
