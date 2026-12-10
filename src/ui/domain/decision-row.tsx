import * as React from "react";
import { cn } from "../lib/cn";
import { Button } from "../primitives/button";
import { Pill } from "../primitives/pill";
import { ChannelInitial } from "./channel-initial";
import type { Aspect, CutStage, Format } from "./stages";

export interface DecisionRowProps {
  title: string;
  /** BCP-47 language of the title, so the right Noto face and shaping are used. */
  lang: string;
  format: Format;
  aspect: Aspect;
  stages: CutStage[];
  gateLabel: string;
  costLabel: string;
  ageLabel: string;
  href: string;
  channelName: string;
  channelIndex: number;
  thumbnail?: React.ReactNode;
  className?: string;
}

const DOT_CLS = {
  done: "bg-positive",
  held: "bg-accent",
  running: "bg-info",
  failed: "bg-negative",
  todo: "bg-border",
} as const;

/** One compact row of the decision queue: channel badge, title, inline stage status, format pill, cost/age, and Review button. */
export function DecisionRow(p: DecisionRowProps) {
  return (
    <article className={cn("flex min-w-0 flex-col gap-3 border-b border-border px-pad py-3 last:border-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4", p.className)}>
      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
        <ChannelInitial name={p.channelName} index={p.channelIndex} className="size-8 shrink-0 text-small" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p lang={p.lang} className="m-0 min-w-0 text-section font-medium leading-snug [overflow-wrap:anywhere]">
            {p.title}
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-small text-muted">
            <span className="font-medium text-text">{p.gateLabel}</span>
            <span aria-hidden className="text-faint">·</span>
            <ul aria-label="Stages" className="m-0 hidden list-none items-center gap-2 p-0 sm:inline-flex">
              {p.stages.slice(0, 4).map((s) => (
                <li key={s.key} className="inline-flex items-center gap-1">
                  <span aria-hidden className={cn("size-1.5 rounded-full", DOT_CLS[s.state])} />
                  <span className={s.state === "held" ? "font-medium text-pill-warning-ink" : s.state === "done" ? "text-text" : "text-faint"}>{s.label}</span>
                </li>
              ))}
            </ul>
            <span aria-hidden className="hidden text-faint sm:inline">·</span>
            <span className="min-w-0 [overflow-wrap:anywhere]">{p.channelName}</span>
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
        <div className="flex items-center gap-2.5 text-small text-muted tabular-nums">
          <Pill>{p.format === "long" ? "Long" : "Short"}</Pill>
          <span className="text-body font-medium text-text">{p.costLabel}</span>
          <span>{p.ageLabel}</span>
        </div>
        <Button asChild variant="secondary" className="min-h-11 sm:min-h-8">
          <a href={p.href} aria-label={`Review ${p.title}`}>
            Review
          </a>
        </Button>
      </div>
    </article>
  );
}
