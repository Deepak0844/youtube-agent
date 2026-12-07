import Link from "next/link";
import { Check, X } from "lucide-react";
import type { StepId, StepView } from "@/server/core/video-page-view";
import { focusRing } from "@/ui/lib/cn";
import { Spinner } from "@/ui/primitives/spinner";

const DOT: Record<StepView["state"], string> = {
  done: "border-positive bg-positive text-ground",
  waiting: "border-accent bg-pill-warning-bg text-pill-warning-ink",
  running: "border-info text-info",
  failed: "border-negative bg-pill-negative-bg text-pill-negative-ink",
  todo: "border-control text-faint",
};

/** The video's steps in order. Each is a link (?tab=), so the address says where you are; the current one is marked for screen readers too. */
export function Stepper({ videoId, steps, at }: { videoId: string; steps: readonly StepView[]; at: StepId | null }) {
  return (
    <ol aria-label="Video steps" data-testid="step-bar" className="m-0 flex min-w-0 shrink-0 list-none overflow-hidden rounded-card border border-border bg-surface p-0">
      {steps.map((s, i) => (
        <li key={s.id} data-step={s.id} data-state={s.state} className={`min-w-0 flex-1 border-border ${i > 0 ? "border-l" : ""} ${at === s.id ? "bg-raised" : ""}`}>
          <Link href={`/videos/${videoId}?tab=${s.id}`} scroll={false} aria-current={at === s.id ? "step" : undefined} className={`relative flex min-h-11 min-w-0 items-center gap-2.5 px-3 py-2 max-sm:flex-col max-sm:gap-1 max-sm:px-1 max-sm:text-center ${focusRing}`}>
            <span aria-hidden className={`flex size-6 shrink-0 items-center justify-center rounded-full border-[1.5px] text-small font-semibold ${DOT[s.state]}`}>
              {s.state === "done" ? <Check size={14} /> : s.state === "failed" ? <X size={14} /> : s.state === "running" ? <Spinner /> : i + 1}
            </span>
            <span className="flex min-w-0 flex-col">
              <span className={`truncate text-body ${at === s.id ? "font-semibold" : "font-medium"} ${s.state === "todo" && at !== s.id ? "text-faint" : ""}`}>{s.label}</span>
              <span className="truncate text-small text-muted max-sm:hidden">{s.sub}</span>
            </span>
            {at === s.id ? <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-text" /> : null}
          </Link>
        </li>
      ))}
    </ol>
  );
}
