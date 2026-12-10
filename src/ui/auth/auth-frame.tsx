import type { ReactNode } from "react";
import { Mark } from "../shell/mark";

// Public pages (sign in, first-time setup) have no app shell. The grey ground carries the wordmark and the stage strip;
// the form sits on a framed card (UI redesign, both themes).
// On a phone only the wordmark row stays above the form. The decorative strip is hidden from assistive tech.
const STAGES = ["Draft", "Build", "Voice", "Render", "Sound", "Check", "Review", "Publish"] as const;
const HELD = "Review";

function Strip() {
  return (
    <div aria-hidden className="mx-auto flex w-full max-w-3xl flex-col gap-3 rounded-card border border-border bg-page p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="m-0 text-body font-semibold tracking-tight text-text">Nothing goes out until you say so.</p>
        <span className="text-small text-muted">YouTube · Instagram</span>
      </div>
      <ol className="m-0 grid list-none grid-cols-4 gap-1.5 p-0 sm:grid-cols-8">
        {STAGES.map((s, i) => {
          const held = s === HELD;
          return (
            <li
              key={s}
              className={
                held
                  ? "flex items-center justify-center rounded-control border border-accent bg-pill-warning-bg px-2 py-1.5 text-small font-medium text-pill-warning-ink tabular-nums"
                  : "flex items-center justify-center rounded-control border border-border bg-surface px-2 py-1.5 text-small text-muted tabular-nums"
              }
            >
              {`${i + 1}. ${s}`}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function AuthFrame({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-1 flex-col justify-between gap-8 bg-ground px-4 py-5 sm:px-gutter lg:py-8">
      <div className="flex items-center gap-2 text-body font-semibold tracking-tight text-text">
        <Mark />
        AI Studio
      </div>
      <div className="flex flex-1 items-center justify-center">
        <section className="flex w-full max-w-md flex-col gap-6 rounded-frame border border-border bg-page p-6 sm:p-8">
          <div className="flex flex-col gap-1">
            <h1 className="text-page-title font-semibold tracking-tight text-text">{title}</h1>
            <p className="m-0 text-body text-muted">{lead}</p>
          </div>
          {children}
        </section>
      </div>
      <Strip />
    </main>
  );
}
