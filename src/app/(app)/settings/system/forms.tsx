"use client";

import { useActionState, useState } from "react";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";
import { Label } from "@/ui/primitives/label";
import { cn, control, focusRing } from "@/ui/lib/cn";
import { saveCutoverAction, saveEngineSwitchAction, saveKillSwitchAction, saveLimitsAction, saveLocalServicesAction, type FormState } from "./actions";

const field = "flex min-w-0 flex-col gap-2";

function Result({ state }: { state: FormState }) {
  if (state.error) {
    return (
      <div role="alert" className="text-body text-pill-negative-ink">
        <p>{state.error}</p>
        {state.lines?.length ? (
          <ul className="mt-1 list-disc pl-5 text-small">
            {state.lines.map((l) => (
              <li key={`${l.line}-${l.reason}`}>{l.line > 0 ? `Line ${l.line}: ` : ""}{l.reason}</li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  }
  return state.ok ? <p role="status" className="text-body text-pill-positive-ink">Saved.</p> : <p role="status" className="sr-only" />;
}

export function LimitsForm(props: { renders: number; jobs: number; warnGb: number; longMinutes: number; renderTimeoutS: number }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveLimitsAction, {});
  return (
    <form action={action} className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className={field}>
          <Label htmlFor="concurrent_renders">Videos rendering at once</Label>
          <Input id="concurrent_renders" name="concurrent_renders" type="number" inputMode="numeric" min={1} max={8} step={1} required defaultValue={props.renders} />
        </div>
        <div className={field}>
          <Label htmlFor="concurrent_jobs">Jobs running at once</Label>
          <Input id="concurrent_jobs" name="concurrent_jobs" type="number" inputMode="numeric" min={1} max={16} step={1} required defaultValue={props.jobs} />
        </div>
        <div className={field}>
          <Label htmlFor="storage_warn_gb">Storage warning (GB)</Label>
          <Input id="storage_warn_gb" name="storage_warn_gb" type="number" inputMode="numeric" min={1} step={1} required defaultValue={props.warnGb} />
        </div>
        <div className={field}>
          <Label htmlFor="max_long_minutes">Longest long video (minutes)</Label>
          <Input id="max_long_minutes" name="max_long_minutes" type="number" inputMode="numeric" min={1} max={240} step={1} required defaultValue={props.longMinutes} />
        </div>
        <div className={field}>
          <Label htmlFor="render_timeout_s">Render time limit (seconds)</Label>
          <Input id="render_timeout_s" name="render_timeout_s" type="number" inputMode="numeric" min={60} max={3600} step={1} required aria-describedby="render-timeout-help" defaultValue={props.renderTimeoutS} />
          <p id="render-timeout-help" className="text-small text-faint">
            A normal video renders well inside the default 600. Maximum 3600.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" loading={pending}>Save limits</Button>
        <Result state={state} />
      </div>
    </form>
  );
}

export function KillSwitchForm({ on }: { on: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveKillSwitchAction, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <label className="flex min-h-11 items-center gap-3 text-body">
        <input type="checkbox" name="kill" defaultChecked={on} className="size-5 accent-[var(--text)]" />
        Stop every upload (kill switch)
      </label>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" loading={pending}>Save</Button>
        <Result state={state} />
      </div>
    </form>
  );
}

const selectClass = cn("w-full rounded-control border border-control bg-surface px-4 text-body text-text", control, focusRing);

export function EngineSwitchForm({ on, model, filmLimitInr }: { on: boolean; model: "sonnet" | "opus"; filmLimitInr: number }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveEngineSwitchAction, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <label className="flex min-h-11 items-center gap-3 text-body">
        <input type="checkbox" name="engine" defaultChecked={on} className="size-5 accent-[var(--text)]" />
        Make films (Claude Code on your subscription)
      </label>
      <div className={field}>
        <Label htmlFor="engine-model">Model</Label>
        <select id="engine-model" name="model" defaultValue={model} className={selectClass}>
          <option value="sonnet">Sonnet (default)</option>
          <option value="opus">Opus: about twice the price, so a film reaches its limit much sooner</option>
        </select>
      </div>
      <div className={field}>
        <Label htmlFor="film-limit">Rupee limit for each new film (list price)</Label>
        <Input id="film-limit" name="film_limit" type="number" inputMode="numeric" min={50} max={5000} step={1} required defaultValue={filmLimitInr} />
        <p className="m-0 text-small text-muted">Films already started keep their own limit. The limit is not exact: the last reply can go over it.</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" loading={pending}>Save</Button>
        <Result state={state} />
      </div>
    </form>
  );
}

export function CutoverForm({ done }: { done: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveCutoverAction, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <label className="flex min-h-11 items-center gap-3 text-body">
        <input type="checkbox" name="cutover" defaultChecked={done} className="size-5 accent-[var(--text)]" />
        Go-live cutover done
      </label>
      <div className={field}>
        <Label htmlFor="typed">Type GO LIVE to turn it on</Label>
        <Input id="typed" name="typed" autoComplete="off" spellCheck={false} />
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" loading={pending}>Save</Button>
        <Result state={state} />
      </div>
    </form>
  );
}

export function LocalServicesForm({ entries, max }: { entries: string[]; max: number }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveLocalServicesAction, {});
  // Controlled on purpose: React resets uncontrolled fields after every form action, which would wipe what was typed
  // when the server refuses it (the messages name its line numbers). The saved list from the server replaces the text
  // whenever it changes (after a successful save it comes back normalised).
  const saved = entries.join("\n");
  const [text, setText] = useState(saved);
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    setText(saved);
  }
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className={field}>
        <Label htmlFor="services">Allowed local services, one per line</Label>
        <textarea
          id="services"
          name="services"
          rows={Math.max(4, Math.min(entries.length + 2, 10))}
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-describedby="services-help"
          className="min-h-28 w-full rounded-card border border-control bg-surface px-4 py-3 font-mono text-body text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
        />
        <p id="services-help" className="text-small text-faint">
          Exact host and port, for example localhost:11434 or 192.168.1.20:1234. No wildcards or ranges, at most {max}.
        </p>
      </div>
      <label className="flex min-h-11 items-center gap-3 text-body">
        <input type="checkbox" name="confirm" className="size-5 accent-[var(--text)]" />
        I understand the app will be allowed to call any address I add. (Needed only when adding.)
      </label>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" loading={pending}>Save list</Button>
        <Result state={state} />
      </div>
    </form>
  );
}
