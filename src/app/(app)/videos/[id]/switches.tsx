"use client";

import { useState } from "react";
import { cn, focusRing } from "@/ui/lib/cn";

const CHOICE = "min-h-11 rounded-full border border-border px-3 text-small text-muted aria-pressed:border-text aria-pressed:bg-text aria-pressed:text-ground sm:min-h-8";

function Choices({ label, choices, on, pick, className }: { label: string; choices: { id: string; label: string }[]; on: string; pick: (id: string) => void; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn("flex flex-wrap gap-1", className)}>
      {choices.map((c) => <button key={c.id} type="button" aria-pressed={on === c.id} onClick={() => pick(c.id)} className={cn(CHOICE, focusRing)}>{c.label}</button>)}
    </div>
  );
}

/** The script box: switches between its views. Every view stays mounted, so a half-filled form is not lost. */
export function ScriptBox({ head, notice, panes }: { head?: React.ReactNode; notice?: React.ReactNode; panes: { id: string; label: string; node: React.ReactNode }[] }) {
  const [picked, setPicked] = useState("");
  const on = panes.some((p) => p.id === picked) ? picked : (panes[0]?.id ?? "");
  return (
    <section aria-label="Script" data-testid="script-box" className="pane vpage-script flex min-w-0 flex-col gap-3 rounded-card border border-border bg-surface p-pad">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h2 className="m-0 text-section font-semibold">Script</h2>
          {panes.length > 1 ? <Choices label="Script views" choices={panes} on={on} pick={setPicked} /> : null}
        </div>
        {head}
      </div>
      {notice}
      <div role="group" aria-label="Script text" tabIndex={0} className={cn("pane-body flex min-w-0 flex-col gap-3", focusRing)}>
        {panes.map((p) => <div key={p.id} hidden={p.id !== on} data-pane={p.id} className={p.id === on ? "flex min-w-0 flex-col gap-3" : undefined}>{p.node}</div>)}
      </div>
    </section>
  );
}

/** Script left, picture right. On a narrow screen a switch picks one of the two. */
export function Split({ visualLabel, start, children }: { visualLabel: string; start: "script" | "visual"; children: React.ReactNode }) {
  const [side, setSide] = useState<string>(start);
  return (
    <>
      <Choices label="Show" className="lg:hidden" choices={[{ id: "script", label: "Script" }, { id: "visual", label: visualLabel }]} on={side} pick={setSide} />
      <div data-side={side} className="vpage-cols">{children}</div>
    </>
  );
}
