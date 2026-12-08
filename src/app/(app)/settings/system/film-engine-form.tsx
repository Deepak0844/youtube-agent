"use client";

import { useActionState, useState } from "react";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";
import { Label } from "@/ui/primitives/label";
import { cn, control, focusRing } from "@/ui/lib/cn";
import { checkPicturesAction, saveFilmEngineAction, type FormState } from "./actions";

const field = "flex min-w-0 flex-col gap-2";
const selectClass = cn("w-full rounded-control border border-control bg-surface px-4 text-body text-text", control, focusRing);
const note = "m-0 text-small text-muted";
const free = (m: string) => m === "opencode/big-pickle" || m.endsWith("-free");
const label = (m: string) => (free(m) ? `${m} (free)` : m);

function Result({ state, done }: { state: FormState; done: string }) {
  if (state.error) return <p role="alert" className="m-0 text-body text-pill-negative-ink">{state.error}</p>;
  return state.ok ? <p role="status" className="m-0 text-body text-pill-positive-ink">{done}</p> : <p role="status" className="sr-only" />;
}

export interface FilmEngineProps {
  researchRunner: "claude_code" | "opencode";
  buildRunner: "claude_code" | "opencode";
  researchModel: string;
  buildModel: string;
  path: string;
  sees: Record<string, boolean>;
  /** null: OpenCode was not found. */
  program: { version: string; bin: string } | null;
  models: string[];
}

export function FilmEngineForm(p: FilmEngineProps) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveFilmEngineAction, {});
  const [check, checkAction, checking] = useActionState<FormState, FormData>(checkPicturesAction, {});
  const [research, setResearch] = useState(p.researchRunner);
  const [build, setBuild] = useState(p.buildRunner);
  const all = [...new Set([p.researchModel, ...p.models])];
  const seeing = [...new Set([p.buildModel, ...p.models.filter((m) => p.sees[m] === true)])];
  const runner = (name: string, value: string, set: (v: "claude_code" | "opencode") => void, text: string) => (
    <div className={field}>
      <Label htmlFor={name}>{text}</Label>
      <select id={name} name={name} value={value} onChange={(e) => set(e.target.value as "claude_code" | "opencode")} className={selectClass}>
        <option value="claude_code">Claude Code</option>
        <option value="opencode">OpenCode</option>
      </select>
    </div>
  );
  return (
    <div className="flex flex-col gap-6">
      <p className={note}>{p.program ? `OpenCode ${p.program.version} found at ${p.program.bin}.` : "OpenCode was not found. Install the OpenCode desktop app or type where it is below."}</p>
      <form action={action} className="flex flex-col gap-4">
        {runner("research_runner", research, setResearch, "Research and script")}
        <div className={cn(field, research !== "opencode" && "hidden")}>
          <Label htmlFor="research_model">OpenCode model for research</Label>
          <select id="research_model" name="research_model" defaultValue={p.researchModel} className={selectClass}>
            {all.map((m) => <option key={m} value={m}>{label(m)}</option>)}
          </select>
          <p className={note}>Free models may write weaker scripts. Read the script before you approve it.</p>
        </div>
        {runner("build_runner", build, setBuild, "Drawing the film")}
        <div className={cn(field, build !== "opencode" && "hidden")}>
          <Label htmlFor="build_model">OpenCode model for drawing</Label>
          <select id="build_model" name="build_model" defaultValue={p.buildModel} className={selectClass}>
            {seeing.map((m) => <option key={m} value={m}>{label(m)}</option>)}
          </select>
          <p className={note}>Only models checked to see pictures are listed. Check more below.</p>
        </div>
        <div className={field}>
          <Label htmlFor="path">Where OpenCode is (leave empty to let the app find it)</Label>
          <Input id="path" name="path" defaultValue={p.path} maxLength={500} />
        </div>
        <p className={note}>Free OpenCode models cost ₹0. A paid one is billed to your OpenCode account, and the film&apos;s rupee limit still applies.</p>
        <div className="flex flex-wrap items-center gap-4">
          <Button type="submit" loading={pending}>Save engines</Button>
          <Result state={state} done="Saved." />
        </div>
      </form>
      {p.models.length > 0 ? (
        <form action={checkAction} className="flex flex-col gap-4">
          <div className={field}>
            <Label htmlFor="check-model">Check that a model can see pictures</Label>
            <select id="check-model" name="model" defaultValue={p.buildModel} className={selectClass}>
              {p.models.map((m) => <option key={m} value={m}>{label(m)}{p.sees[m] === true ? ": sees pictures" : p.sees[m] === false ? ": cannot see" : ""}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Button type="submit" loading={checking}>Check pictures</Button>
            <Result state={check} done="It can see pictures." />
          </div>
        </form>
      ) : null}
    </div>
  );
}
