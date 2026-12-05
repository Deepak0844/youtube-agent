"use client";

import { useActionState } from "react";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";
import { Label } from "@/ui/primitives/label";
import type { MetaAppView } from "@/server/db/meta-app";
import { saveMetaAppAction } from "./actions";
import { IDLE_META, type MetaSaveState } from "./state";

function Field({ id, label, hint, error, secret }: { id: string; label: string; hint: string; error?: string; secret?: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={id} type={secret ? "password" : "text"} inputMode={secret ? "text" : "numeric"} spellCheck={false} autoCapitalize="none" aria-invalid={!!error} aria-describedby={error ? `${id}-err` : undefined} className="font-mono" />
      {error ? (
        <p id={`${id}-err`} role="alert" className="text-small text-negative">
          {error}
        </p>
      ) : (
        <p className="text-small text-faint">{hint}</p>
      )}
    </div>
  );
}

export function MetaAppForm({ view, disabled }: { view: MetaAppView | null; disabled: boolean }) {
  const [state, action, pending] = useActionState<MetaSaveState, FormData>(saveMetaAppAction, IDLE_META);
  const e = state.fieldErrors ?? {};
  return (
    <form action={action} autoComplete="off" className="flex flex-col gap-5">
      <fieldset disabled={disabled || pending} className="flex flex-col gap-5">
        <Field id="appId" label="App ID" error={e.appId} hint={view ? `Stored: ${view.appId}. Enter it again to save.` : "Meta for Developers, your app, App settings, Basic."} />
        <Field id="secret" label="App secret" secret error={e.secret} hint={view?.secretStored ? "Stored. Leave empty to keep it." : "Same page as the App ID."} />
        <Field id="igAppId" label="Instagram app ID (for Instagram login)" error={e.igAppId} hint={view?.igAppId ? `Stored: ${view.igAppId}.` : "Instagram, API setup with Instagram login. Leave empty if every account is linked to a Facebook Page."} />
        <Field id="igSecret" label="Instagram app secret" secret error={e.igSecret} hint={view?.igSecretStored ? "Stored. Leave empty to keep it." : "Shown next to the Instagram app ID."} />
      </fieldset>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={disabled || pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        <p role="status" className={`text-small ${state.status === "error" ? "text-negative" : "text-muted"}`}>
          {state.message ?? ""}
        </p>
      </div>
    </form>
  );
}
