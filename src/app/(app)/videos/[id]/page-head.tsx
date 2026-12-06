import Link from "next/link";
import type { ReactNode } from "react";
import { Check, X } from "lucide-react";
import { microToUsd } from "@/server/core/llm-catalog";
import type { StageName } from "@/server/core/pipeline-plan";
import { STAGE_LABELS, stepBar, publishStep, forceRerunOffered, type StepBarState } from "@/server/core/video-page-view";
import { FORMAT_WORDS, KIND_WORDS, LANGUAGE_WORDS, STATUS_WORDS } from "@/server/core/videos-view";
import type { VideoPage } from "@/server/db/video-page";
import { focusRing } from "@/ui/lib/cn";
import { Pill } from "@/ui/primitives/pill";
import { Pop } from "@/ui/primitives/pop";
import { Spinner } from "@/ui/primitives/spinner";
import { CancelForm } from "../../queue/forms";
import { LiveFeed } from "../../queue/live-feed";
import { LIVE_REFRESH_MS } from "@/server/core/upload-progress-text";
import { ForceRerunForm } from "./controls";

const usd = (micro: number) => `$${microToUsd(micro)}`;
const dt = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

/** Steps whose free "re-run this step" the app offers right now. A film's finished render has nothing to redo. */
export function forceOffered(p: VideoPage) {
  const anyActive = Object.values(p.runStatus).some((r) => r === "queued" || r === "running" || r === "needs_decision");
  return p.stages.filter((s) => !(p.film && s.stage === "render") && forceRerunOffered(s.stage as StageName, p.runStatus[s.stage as StageName], p.head.status, anyActive, p.hasUpload));
}

function Cost({ p }: { p: VideoPage }) {
  const film = p.film;
  const label = film ? `₹${film.usedInr.toLocaleString("en-IN")} of ₹${film.limitInr.toLocaleString("en-IN")}` : `${usd(p.spend.totalMicroUsd)} spent`;
  return (
    <Pop label={label} name={`Cost: ${label}`} testid="cost-button">
      {film ? (
        <>
          <p data-testid="film-money" className="m-0 text-body tabular-nums">{film.money}</p>
          {film.steps.length > 0 ? (
            <ul aria-label="Cost by step" className="m-0 flex list-none flex-col p-0 text-small">
              {film.steps.map((s) => (
                <li key={s.label} className="flex justify-between gap-4 border-b border-rule py-1.5 last:border-0">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{s.label}</span>
                  <span className="shrink-0 text-muted tabular-nums">{s.minutes} min · ₹{s.inr}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <p data-testid="film-cost-note" className="m-0 text-small text-muted">A film has no cost plan. Paid services only (such as a paid voice):</p>
        </>
      ) : null}
      <p className="m-0 text-body"><span data-testid="total-spend" className="font-semibold tabular-nums">{usd(p.spend.totalMicroUsd)} spent</span>{p.spend.heldMicroUsd > 0 ? <span className="text-muted">, {usd(p.spend.heldMicroUsd)} held for calls still open</span> : null}</p>
      {p.spend.rows.length === 0 ? <p className="m-0 text-small text-muted">No paid service has been used on this video.</p> : (
        <ul aria-label="Spend by step" className="m-0 flex list-none flex-col gap-1 p-0 text-small">{p.spend.rows.map((r) => <li key={r.stage} className="flex justify-between gap-4"><span>{STAGE_LABELS[r.stage as StageName] ?? r.stage}</span><span className="tabular-nums text-muted">{usd(r.spentMicroUsd)}</span></li>)}</ul>
      )}
    </Pop>
  );
}

export function PageHead({ p, cancel }: { p: VideoPage; cancel: boolean }) {
  const status = STATUS_WORDS[p.head.status];
  const force = forceOffered(p);
  return (
    <header className="vhead relative flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <Link href="/videos" className="text-small text-muted hover:text-text">← Videos</Link>
        <h1 lang={p.head.language} className="m-0 min-w-0 text-title font-semibold tracking-tight [overflow-wrap:anywhere]">{p.head.topic}</h1>
        <Pill tone={status.tone}>{status.label}</Pill>
        <div className="ml-auto flex items-center gap-2">
          <Cost p={p} />
          {cancel || force.length > 0 ? (
            <Pop label="⋯" name="More" testid="more-button">
              {force.map((s) => (
                <ForceRerunForm key={s.stage} videoId={p.head.id} stage={s.stage} label={STAGE_LABELS[s.stage as StageName]} />
              ))}
              {cancel ? <CancelForm videoId={p.head.id} topic={p.head.topic} /> : null}
            </Pop>
          ) : null}
        </div>
      </div>
      <p className="m-0 flex min-w-0 flex-wrap gap-x-3 text-small text-muted">
        {p.film ? <span data-testid="video-style">Style: {p.film.style}</span> : null}
        <span>{LANGUAGE_WORDS[p.head.language]}</span>
        <span data-testid="video-kind">Type: {KIND_WORDS[p.head.kind]}, {FORMAT_WORDS[p.head.format].toLowerCase()}</span>
        <span>Started {dt.format(new Date(p.head.createdAt))} IST</span>
        <VersionNotes p={p} />
        <LiveFeed everyMs={p.uploadStatus === "uploading" ? LIVE_REFRESH_MS : p.film?.running ? 5000 : undefined} />
      </p>
    </header>
  );
}

/** The other-language films of this film, or the film this one is a version of. */
function VersionNotes({ p }: { p: VideoPage }) {
  const v = p.versions;
  const word = (l: string) => LANGUAGE_WORDS[l as keyof typeof LANGUAGE_WORDS] ?? l;
  const lines: ReactNode[] = [];
  if (v.of) lines.push(<span key="of" data-testid="version-of">Version of <Link href={`/videos/${v.of.id}`} className="underline">{v.of.topic}</Link></span>);
  for (const m of v.made) lines.push(<span key={m.id} data-testid="version-made"><Link href={`/videos/${m.id}`} className="underline">{word(m.lang)} version</Link>: {m.status}{m.channelTitle ? `, uploads to ${m.channelTitle}` : `. Connect a ${word(m.lang)} channel to upload`}</span>);
  for (const w of v.waiting) lines.push(<span key={w.lang} data-testid="version-waiting">{word(w.lang)} version starts when you approve this film{w.channelTitle ? `, uploads to ${w.channelTitle}` : `. No ${word(w.lang)} channel yet, so it will not upload`}</span>);
  if (lines.length === 0) return null;
  return (
    <>
      {lines}
      <span className="text-faint">Background music is timed to the main film, so it may drift in a language version.</span>
    </>
  );
}

const STEP_LOOK: Record<StepBarState, string> = {
  done: "text-text",
  waiting: "bg-pill-warning-bg text-pill-warning-ink",
  running: "text-text",
  failed: "bg-pill-negative-bg text-pill-negative-ink",
  todo: "text-faint",
};
const STEP_WORD: Record<StepBarState, string> = { done: "done", waiting: "waiting for you", running: "running", failed: "failed", todo: "to do" };

/** One line of steps, ending in Publish: done ✓, waiting for you, running, failed ✕, to do; words and marks, not colour alone. */
export function Progress({ p }: { p: VideoPage }) {
  const steps = [...stepBar(p.stages), { label: p.uploadPct !== null ? `Publish · ${p.uploadPct}%` : "Publish", state: publishStep(p.uploadStatus, p.openGate) }];
  return (
    // tabIndex: with four or more steps the bar scrolls on a phone, and the keyboard must be able to scroll it.
    <ol tabIndex={0} aria-label="Progress" data-testid="step-bar" className={`m-0 flex min-w-0 shrink-0 list-none overflow-x-auto rounded-card border border-border bg-surface p-0 ${focusRing}`}>
      {steps.map((s, i) => (
        <li key={i} className={`flex min-w-max flex-1 flex-col border-r border-border px-3 py-1 last:border-0 ${STEP_LOOK[s.state]}`}>
          <span className="text-small">{i + 1} · {STEP_WORD[s.state]}</span>
          <span className="flex items-center gap-1.5 text-body font-medium whitespace-nowrap">
            {s.state === "done" ? <Check size={14} aria-hidden className="text-positive" /> : s.state === "failed" ? <X size={14} aria-hidden /> : s.state === "running" ? <Spinner /> : null}
            {s.label}
          </span>
        </li>
      ))}
    </ol>
  );
}
