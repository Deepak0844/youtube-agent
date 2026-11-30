import type { GateContent } from "@/server/db/queue-data";
import { Pill } from "@/ui/primitives/pill";

// A film's plan on its approval card: facts, treatment, spoken lines. Every word here was written by the AI after reading
// web pages, so it is shown as plain text; only http and https addresses become links.

type Plan = Extract<GateContent, { kind: "film_plan" }>;
const LABEL = { sourced: "Sourced", calculated: "Calculated", typical: "Typical" } as const;
const head = "px-2 py-2 text-small font-normal text-faint first:pl-0";
const cell = "px-2 py-3 align-top [overflow-wrap:anywhere] first:pl-0";

export const filmAsk = (c: Plan): string =>
  `Approving makes the film from this plan, speaking exactly these lines. It uses your Claude subscription. Claude stops at about ₹${c.limitInr}; the last reply can go over. A paid voice is counted separately. ₹${c.usedInr} used so far.`;

export function FilmPlan({ c, lang }: { c: Plan; lang: string }) {
  return (
    <div data-testid="film-plan" className="flex min-w-0 flex-col gap-5">
      <section aria-label="Spoken lines" className="flex min-w-0 flex-col gap-2">
        <h3 className="m-0 text-section font-medium">Spoken lines ({c.lines.length})</h3>
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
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
      </section>

      <section aria-label="Facts" className="flex min-w-0 flex-col gap-2">
        <h3 className="m-0 text-section font-medium">Facts ({c.facts.length})</h3>
        <p className="m-0 max-w-[68ch] text-small text-muted">The notes are the film&rsquo;s own words, not quotes from the pages. Before publishing, you check the links on the video&rsquo;s Evidence tab.</p>
        {c.facts.length === 0 ? <p className="m-0 text-body text-muted">This plan lists no facts.</p> : (
          <div className="min-w-0 overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-left text-body">
              <caption className="sr-only">The film&rsquo;s facts and where they come from</caption>
              <thead>
                <tr className="border-b border-rule">
                  <th scope="col" className={head}>Fact</th>
                  <th scope="col" className={head}>Kind</th>
                  <th scope="col" className={head}>Links</th>
                  <th scope="col" className={head}>Film&rsquo;s note</th>
                </tr>
              </thead>
              <tbody>
                {c.facts.map((f, i) => (
                  <tr key={i} className="border-b border-rule">
                    <td className={cell}>{f.claim}</td>
                    <td className={cell}><Pill tone={f.label === "typical" ? "warning" : "neutral"}>{LABEL[f.label]}</Pill></td>
                    <td className={cell}>
                      {f.links.length > 0 ? (
                        <ul className="m-0 flex list-none flex-col gap-1 p-0">
                          {f.links.map((href) => <li key={href}><a href={href} target="_blank" rel="noreferrer" className="underline">{href}</a></li>)}
                        </ul>
                      ) : <span className="text-muted">{f.linkText || "None"}</span>}
                    </td>
                    <td className={`${cell} text-muted`}>{f.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {c.skipped.length > 0 ? (
          <div role="note" data-testid="film-skipped" className="flex min-w-0 flex-col gap-2 rounded-card bg-pill-warning-bg p-4 text-pill-warning-ink">
            <p className="m-0 text-body">These fact lines could not be read; they will not be on the facts screen.</p>
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-small">
              {c.skipped.map((line, i) => <li key={i} className="[overflow-wrap:anywhere]">{line}</li>)}
            </ul>
          </div>
        ) : null}
      </section>

      <details className="min-w-0 rounded-card border border-border">
        <summary className="min-h-11 cursor-pointer px-4 py-3 text-body font-medium">Treatment (the director&rsquo;s plan)</summary>
        <pre tabIndex={0} aria-label="Treatment text" className="m-0 max-h-[60vh] overflow-auto whitespace-pre-wrap border-t border-border p-4 font-sans text-body [overflow-wrap:anywhere]">{c.treatment}</pre>
      </details>
    </div>
  );
}
