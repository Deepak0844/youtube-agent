import type { FilmPanelData } from "@/server/db/video-page";
import { Progress } from "@/ui/primitives/progress";
import { Spinner } from "@/ui/primitives/spinner";
import { AllowMoreForm } from "./controls";

// A film's own panel: what is being made now (with the time left in IST), and what it has used of its rupee limit.
export function FilmPanel({ videoId, film }: { videoId: string; film: FilmPanelData }) {
  return (
    <section aria-label="Film progress and cost" data-testid="film-panel" className="flex min-w-0 flex-col gap-4 rounded-card border border-border bg-surface p-pad">
      {film.running ? (
        <div data-testid="film-running" className="flex min-w-0 flex-col gap-2">
          <p className="m-0 flex flex-wrap items-center gap-2 text-body">
            {film.running.percent === null ? <Spinner /> : null}
            <span className="font-medium">{film.running.label}</span>
            <span className="text-muted tabular-nums">{film.running.percent !== null ? `about ${film.running.percent}% · ` : ""}{film.running.eta}</span>
          </p>
          {film.running.percent !== null ? <Progress value={film.running.percent} aria-label={`${film.running.label} progress`} /> : null}
          {film.running.note ? <p data-testid="film-now" className="m-0 text-small text-muted tabular-nums [overflow-wrap:anywhere]">{film.running.note} · updated {film.running.heard}</p> : null}
        </div>
      ) : null}
      {film.paused ? <p role="status" data-testid="film-paused" className="m-0 max-w-prose rounded-card bg-pill-warning-bg p-4 text-body text-pill-warning-ink">Paused. {film.paused}</p> : null}
      {film.downloads.length > 0 ? (
        <ul aria-label="Film downloads" className="m-0 flex list-none flex-wrap gap-x-4 p-0">
          {film.downloads.map((d) => <li key={d.label}><a href={d.href} download className="inline-flex min-h-11 items-center text-body underline sm:min-h-9">{d.label}</a></li>)}
        </ul>
      ) : null}
      <div className="flex min-w-0 flex-col gap-2">
        <h2 className="m-0 text-section font-semibold">Cost</h2>
        <p data-testid="film-money" className="m-0 text-body tabular-nums">{film.money}</p>
        {film.steps.length > 0 ? (
          <ul className="m-0 flex max-w-xl list-none flex-col p-0 text-small">
            {film.steps.map((s) => (
              <li key={s.label} className="flex justify-between gap-4 border-b border-rule py-1.5 last:border-0">
                <span className="min-w-0 [overflow-wrap:anywhere]">{s.label}</span>
                <span className="shrink-0 text-muted tabular-nums">{s.minutes} min · ₹{s.inr}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {film.allowMore ? <AllowMoreForm videoId={videoId} limitInr={film.limitInr} /> : null}
      </div>
    </section>
  );
}
