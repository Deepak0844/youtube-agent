"use client";

import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { formatIst } from "@/server/core/display-format";
import type { IdeaRow } from "@/server/db/ideas";
import { cn, fade, focusRing } from "@/ui/lib/cn";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger } from "@/ui/primitives/alert-dialog";
import { Button } from "@/ui/primitives/button";
import { Pill } from "@/ui/primitives/pill";
import { createSeriesFromIdeaAction, dismissIdeaAction, dismissUnprovenAction, type IdeaFormState } from "./actions";

// The ranked list and the detail of one idea. Titles and links come from YouTube and the web: shown as text, never acted on.

const TAGS = { feed: ["Shorts feed", "positive"], search: ["Search", "info"], timely: ["Timely", "warning"] } as const;
const FILTERS = [["all", "All"], ["feed", "Shorts feed"], ["search", "Search"], ["timely", "Timely"]] as const;
const FORMATS = { explainer: "Explainer", riddle: "Riddle", story: "Story", series: "Series" } as const;
const PARTS = [["demand", "People watching this topic"], ["breakout", "Breakout videos found"], ["room", "Room for one more"], ["fit", "Fits this channel"]] as const;
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

function proofLine(i: IdeaRow): string {
  if (i.status === "drafted") return i.seriesId ? "Made into a series" : "Made into a film";
  if (i.status !== "proposed") return "Drafting…";
  if (i.proofExpired) return "Proof expired";
  const top = i.evidence.find((e) => e.views !== null);
  if (top) return `Top video ${compact.format(top.views!)} views`;
  return i.evidence.length ? `${i.evidence.length} web page${i.evidence.length === 1 ? "" : "s"}` : "No proof yet";
}

function Detail({ idea }: { idea: IdeaRow }) {
  const [state, dismiss, dismissing] = useActionState<IdeaFormState, FormData>(dismissIdeaAction, {});
  const [series, createSeries, creating] = useActionState<IdeaFormState, FormData>(createSeriesFromIdeaAction, {});
  const links = idea.evidence.length ? idea.evidence.map((e) => ({ url: e.url, text: e.title || e.url, views: e.views })) : idea.sources.map((url) => ({ url, text: url, views: null }));
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="min-w-0">
        <h3 className="m-0 break-words text-title font-semibold">{idea.topic}</h3>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Pill tone={idea.proofScore !== null && idea.proofScore >= 70 ? "warning" : "neutral"}>{idea.proofScore === null ? proofLine(idea) : `Score ${idea.proofScore}/100`}</Pill>
          <Pill>{FORMATS[idea.format]}</Pill>
          {idea.tag ? <Pill tone={TAGS[idea.tag][1]}>{TAGS[idea.tag][0]}</Pill> : null}
        </div>
        <p className="mt-1.5 mb-0 text-small text-muted">
          <span data-testid="idea-channel">{idea.channelId ? `Channel: ${idea.channelTitle || idea.channelId}` : "General"}</span> · Added {formatIst(new Date(idea.createdAt))}
        </p>
      </div>
      {idea.hook ? (
        <div className="rounded-control border border-border bg-raised/70 p-3.5">
          <p className="m-0 mb-1 text-small font-medium text-muted">Opening hook</p>
          <p className="m-0 break-words text-body text-text">&ldquo;{idea.hook}&rdquo;</p>
        </div>
      ) : null}
      {idea.why ? <p className="m-0 break-words text-body text-muted"><span className="font-medium">Why:</span> {idea.why}</p> : null}
      {idea.extra.answer ? (
        <details className="text-body">
          <summary className={cn("cursor-pointer font-medium", focusRing)}>Show answer</summary>
          <p className="mt-1 mb-0 break-words">{idea.extra.answer}</p>
        </details>
      ) : null}
      {idea.extra.episodes ? (
        <div className="min-w-0">
          <h4 className="m-0 text-body font-semibold">Parts</h4>
          <ol className="m-0 mt-1 pl-5 text-small">
            {idea.extra.episodes.map((e, n) => (
              <li key={n} className="break-words py-0.5">{e.title}{e.oneLine ? <span className="text-muted"> · {e.oneLine}</span> : null}</li>
            ))}
          </ol>
        </div>
      ) : null}
      {idea.parts ? (
        <dl className="m-0 flex flex-col gap-2">
          {PARTS.map(([key, label]) => (
            <div key={key}>
              <div className="flex justify-between gap-2 text-small"><dt>{label}</dt><dd className="m-0 text-muted tabular-nums">{idea.parts![key]}</dd></div>
              <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-raised"><div className="h-full bg-accent" style={{ width: `${idea.parts![key]}%` }} /></div>
            </div>
          ))}
        </dl>
      ) : null}
      {links.length ? (
        <div className="min-w-0">
          <h4 className="m-0 text-body font-semibold">{idea.evidence.length ? "Proof" : "Sources"}</h4>
          <ul className="m-0 mt-1 list-none p-0">
            {links.map((l) => (
              <li key={l.url} className="flex min-w-0 justify-between gap-3 border-b border-rule py-1.5 text-small last:border-0">
                <a href={l.url} target="_blank" rel="noopener noreferrer" className="min-w-0 break-words underline [overflow-wrap:anywhere]">{l.text}</a>
                {l.views === null ? null : <span className="whitespace-nowrap font-medium tabular-nums">{compact.format(l.views)} views</span>}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {idea.status === "proposed" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-4">
          <form action={dismiss}>
            <input type="hidden" name="id" value={idea.id} />
            <Button type="submit" variant="secondary" loading={dismissing}>Not this one</Button>
          </form>
          {/* Opens the New video form filled in. Only that form starts a film, because starting one spends money. */}
          {idea.format === "series" ? (
            <form action={createSeries}>
              <input type="hidden" name="id" value={idea.id} />
              <Button type="submit" loading={creating}>Create series</Button>
            </form>
          ) : (
            <Button asChild><Link href={`/videos/new?idea=${idea.id}`}>Make a film →</Link></Button>
          )}
        </div>
      ) : idea.seriesId ? (
        <p className="m-0 text-body"><Link className="underline" href={`/series/${idea.seriesId}`}>Open the series</Link></p>
      ) : idea.status === "drafted" && idea.videoId ? (
        <p className="m-0 text-body"><Link className="underline" href={`/videos/${idea.videoId}`}>Open the video</Link></p>
      ) : null}
      {series.error ? <p role="alert" className="m-0 text-body text-pill-negative-ink">{series.error}</p> : null}
      {state.error ? <p role="alert" className="m-0 text-body text-pill-negative-ink">{state.error}</p> : null}
      {idea.proofScore === null ? null : <p className="m-0 text-small text-muted">The score compares ideas. It does not promise views.</p>}
    </div>
  );
}

function ClearUnproven({ count }: { count: number }) {
  const [state, run] = useActionState<IdeaFormState, FormData>(dismissUnprovenAction, {});
  return (
    <>
      <AlertDialog>
        <AlertDialogTrigger asChild><Button variant="ghost">Clear {count} without proof</Button></AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogTitle>Clear ideas without proof?</AlertDialogTitle>
          <AlertDialogDescription>This dismisses every waiting idea that has no proof, on all channels ({count} shown here). It cannot be undone.</AlertDialogDescription>
          <div className="flex flex-wrap justify-end gap-3">
            <AlertDialogCancel>Keep them</AlertDialogCancel>
            <form action={run}><AlertDialogAction type="submit">Clear them</AlertDialogAction></form>
          </div>
        </AlertDialogContent>
      </AlertDialog>
      {state.error ? <span role="alert" className="text-small text-pill-negative-ink">{state.error}</span> : null}
    </>
  );
}

export function IdeaList({ ideas, showChannel }: { ideas: IdeaRow[]; showChannel: boolean }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  const [kind, setKind] = useState<"all" | keyof typeof FORMATS>("all");
  const [selected, setSelected] = useState("");
  const panel = useRef<HTMLElement>(null);
  const rows = ideas.filter((i) => (filter === "all" || i.tag === filter) && (kind === "all" || i.format === kind));
  const current = rows.find((i) => i.id === selected) ?? rows[0];
  const unproven = ideas.filter((i) => i.status === "proposed" && i.proofScore === null && !i.proofExpired).length;
  const pick = (id: string) => {
    setSelected(id);
    // Narrow screens put the detail under the list, so bring it into view.
    if (!window.matchMedia("(min-width: 1280px)").matches) panel.current?.scrollIntoView({ block: "start" });
  };
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-control border border-border bg-raised p-0.5">
          {FILTERS.map(([key, label]) => (
            <Button key={key} variant={filter === key ? "secondary" : "ghost"} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-small text-muted">
            Format
            <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={cn("min-h-9 rounded-control border border-control bg-surface px-3 text-body text-text", focusRing)}>
              <option value="all">All</option>
              {Object.entries(FORMATS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </label>
          {unproven ? <ClearUnproven count={unproven} /> : null}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="m-0 text-body text-muted">No ideas of this kind yet. Press Find new ideas.</p>
      ) : (
        <div className="grid min-w-0 gap-layout xl:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] xl:items-start">
          <ul aria-label="Ideas, best first" className="m-0 list-none overflow-hidden rounded-card border border-border bg-surface p-0">
            {rows.map((i) => (
              <li key={i.id} className="border-b border-rule last:border-0">
                <button type="button" aria-current={current?.id === i.id} onClick={() => pick(i.id)} className={cn("flex w-full min-w-0 flex-col gap-2 p-3 text-left hover:bg-raised aria-[current=true]:bg-raised", fade, focusRing)}>
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <span className="min-w-0 break-words text-body font-semibold text-text">{i.topic}</span>
                    <div className="flex shrink-0 items-center gap-2 pt-0.5">
                      {i.proofScore !== null ? (
                        <span aria-hidden className="hidden h-1.5 w-10 overflow-hidden rounded-full bg-raised sm:block">
                          <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.min(100, Math.max(0, i.proofScore))}%` }} />
                        </span>
                      ) : null}
                      <span className="text-small font-semibold tabular-nums text-text">{i.proofScore ?? "–"}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-small text-muted">
                    {i.format === "explainer" ? null : <Pill tone="neutral">{FORMATS[i.format]}</Pill>}
                    {i.tag ? <Pill tone={TAGS[i.tag][1]}>{TAGS[i.tag][0]}</Pill> : null}
                    <span>{proofLine(i)}</span>
                    {showChannel ? <span>· {i.channelId ? i.channelTitle || i.channelId : "General"}</span> : null}
                  </div>
                </button>
              </li>
            ))}
          </ul>
          <aside ref={panel} aria-label="Selected idea" className="min-w-0 scroll-mt-4 rounded-card border border-border bg-surface p-pad xl:sticky xl:top-4">
            {current ? <Detail key={current.id} idea={current} /> : null}
          </aside>
        </div>
      )}
    </div>
  );
}
