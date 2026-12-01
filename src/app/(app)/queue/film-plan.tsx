import type { GateContent } from "@/server/db/queue-data";
import { Pill } from "@/ui/primitives/pill";

// A film's plan on its approval card: facts, treatment, spoken lines. Every word here was written by the AI after reading
// web pages, so it is shown as plain text; only http and https addresses become links.

type Plan = Extract<GateContent, { kind: "film_plan" }>;
const LABEL = { sourced: "Sourced", calculated: "Calculated", typical: "Typical" } as const;

export const filmAsk = (c: Plan): string =>
  `Approving makes the film from this plan, speaking exactly these lines. It uses your Claude subscription. Claude stops at about ₹${c.limitInr}; the last reply can go over. A paid voice is counted separately. ₹${c.usedInr} used so far.`;

export function SkippedFacts({ skipped }: { skipped: string[] }) {
  return (
    <div role="note" data-testid="film-skipped" className="flex min-w-0 flex-col gap-2 rounded-card bg-pill-warning-bg p-4 text-pill-warning-ink">
      <p className="m-0 text-body">These fact lines could not be read; they will not be on the facts screen.</p>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-small">
        {skipped.map((line, i) => <li key={i} className="[overflow-wrap:anywhere]">{line}</li>)}
      </ul>
    </div>
  );
}

/** `part` shows one of the three sections, for a page with its own switch (and its own skipped-lines warning). */
export function FilmPlan({ c, lang, part }: { c: Pick<Plan, "lines" | "facts" | "skipped" | "treatment">; lang: string; part?: "lines" | "facts" | "plan" }) {
  const treatment = (className: string) => <pre tabIndex={0} aria-label="Treatment text" data-testid="film-treatment" className={`m-0 whitespace-pre-wrap font-sans text-body [overflow-wrap:anywhere] ${className}`}>{c.treatment}</pre>;
  if (part === "plan") return treatment("");
  return (
    <div data-testid={part === "facts" ? "film-facts" : "film-plan"} className="flex min-w-0 flex-col gap-5">
      {part === "facts" ? null : <section aria-label="Spoken lines" className="flex min-w-0 flex-col gap-2">
        {part ? null : <h3 className="m-0 text-section font-medium">Spoken lines ({c.lines.length})</h3>}
        <ol data-testid="film-lines" className="m-0 flex list-none flex-col gap-2 p-0">
          {c.lines.map((l, i) => (
            <li key={l.id || i} className="flex min-w-0 gap-3 rounded-card bg-raised p-3">
              <span aria-hidden className="text-small text-faint tabular-nums">{i + 1}</span>
              <span className="flex min-w-0 flex-col gap-1">
                <span lang={lang} className="max-w-[68ch] text-body [overflow-wrap:anywhere]">{l.text}</span>
                {l.say !== undefined && l.say !== l.text ? <span className="max-w-[68ch] text-small text-muted [overflow-wrap:anywhere]">Spoken as: <span lang={lang}>{l.say}</span></span> : null}
              </span>
            </li>
          ))}
        </ol>
      </section>}

      {part === "lines" ? null : <section aria-label="Facts" className="flex min-w-0 flex-col gap-2">
        {part ? null : <h3 className="m-0 text-section font-medium">Facts ({c.facts.length})</h3>}
        <p className="m-0 max-w-[68ch] text-small text-muted">The notes are the film&rsquo;s own words, not quotes from the pages. Before publishing, you check the links on the video&rsquo;s Checks tab.</p>
        {c.facts.length === 0 ? <p className="m-0 text-body text-muted">This plan lists no facts.</p> : (
          // A list, not a table: on a phone every fact's links and note must be readable without sideways scrolling.
          <ul aria-label="The film’s facts and where they come from" className="m-0 flex list-none flex-col p-0">
            {c.facts.map((f, i) => (
              <li key={i} className="flex min-w-0 flex-col gap-1 border-b border-rule py-3 first:border-t">
                <span className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                  <span className="min-w-0 text-body [overflow-wrap:anywhere]">{f.claim}</span>
                  <Pill tone={f.label === "typical" ? "warning" : "neutral"}>{LABEL[f.label]}</Pill>
                </span>
                {f.links.length > 0 ? (
                  <span className="flex min-w-0 flex-col gap-1 text-small">
                    {f.links.map((href) => <a key={href} href={href} target="_blank" rel="noreferrer" className="underline [overflow-wrap:anywhere]">{href}</a>)}
                  </span>
                ) : <span className="text-small text-muted [overflow-wrap:anywhere]">Link: {f.linkText || "none"}</span>}
                {f.note ? <span className="text-small text-muted [overflow-wrap:anywhere]">Film&rsquo;s note: {f.note}</span> : null}
              </li>
            ))}
          </ul>
        )}
        {!part && c.skipped.length > 0 ? <SkippedFacts skipped={c.skipped} /> : null}
      </section>}

      {part ? null : (
        <details className="min-w-0 rounded-card border border-border">
          <summary className="min-h-11 cursor-pointer px-4 py-3 text-body font-medium">Treatment (the director&rsquo;s plan)</summary>
          {treatment("max-h-[60vh] overflow-auto border-t border-border p-4")}
        </details>
      )}
    </div>
  );
}
