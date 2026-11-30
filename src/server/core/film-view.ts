import { fmtDuration } from "@/server/core/video-page-view";
import { istTime } from "@/server/engine/limit";
import type { ReportRow } from "@/server/mango/steps";

// What a Mango film shows while it is made: step names, progress, time left (IST) and money. Pure: no IO.

export const FILM_STEP_LABELS = { draft: "Research and plan", render: "Make the film", qa: "Check" } as const;
export const FILM_STEP_VERBS = { draft: "Researching and planning", render: "Making the film", qa: "Checking quality" } as const;

/** Until three films have been timed: the terminal's film took 24 minutes; both paid runs spent about 3 of theirs on research and plan. */
export const BASELINE_MS = { draft: 3 * 60_000, render: 21 * 60_000 } as const;
const TIMED_FILMS = 3;

export function filmEta(a: { step: keyof typeof BASELINE_MS; startedAt: number; now: number; pastMs: readonly number[] }): string {
  const sorted = [...a.pastMs].sort((x, y) => x - y);
  const usual = sorted.length >= TIMED_FILMS ? sorted[sorted.length >> 1]! : BASELINE_MS[a.step];
  const left = usual - (a.now - a.startedAt);
  if (left <= 0) return "taking longer than usual";
  return `about ${fmtDuration(left)} left, ready around ${istTime(new Date(a.now + left), new Date(a.now))} IST`;
}

/** Where each mark of the film step stands, of 100. The AI's own marks are estimates, so the page says "about". */
const VOICE = [5, 15] as const;
const MARKS: Readonly<Record<string, number>> = { "page written": 25, "first frames": 35, "contact sheet pass": 50, "readcheck pass": 60, "sound pass": 68, "film done": 72 };
const RENDER = [75, 97] as const;

export interface FilmProgress {
  voice(line: number, of: number): void;
  milestone(name: string): void;
  /** The final video render's own 0 to 100. */
  render(percent: number): void;
}

/** Progress that only rises and stays under 100 until the step really ends. */
export function createFilmProgress(write: (percent: number) => void): FilmProgress {
  let last = 0;
  const at = (p: number) => {
    const next = Math.min(99, Math.round(p));
    if (next <= last) return;
    last = next;
    write(next);
  };
  const within = ([from, to]: readonly [number, number], share: number) => at(from + (to - from) * Math.max(0, Math.min(1, share)));
  return {
    voice: (line, of) => within(VOICE, of > 0 ? line / of : 0),
    milestone: (name) => at(Object.hasOwn(MARKS, name) ? MARKS[name]! : 0),
    render: (percent) => within(RENDER, percent / 100),
  };
}

interface Reporting {
  progress?(percent: number): void;
}
/**
 * The renderer reports 0 to 100 for every job, however small. Only the final video render may move the film's bar; the
 * rest would jump it to the end.
 */
export function filmRenderer<C extends Reporting, R extends { job: { kind: string } }, A extends unknown[], T, F>(
  inner: { run(ctx: C, req: R): Promise<T>; finish(ctx: C, ...rest: A): Promise<F> },
  progress: FilmProgress,
): { run(ctx: C, req: R): Promise<T>; finish(ctx: C, ...rest: A): Promise<F> } {
  const quiet = (ctx: C): C => ({ ...ctx, progress: undefined });
  return {
    run: (ctx, req) => inner.run(req.job.kind === "video" ? { ...ctx, progress: (p: number) => progress.render(p) } : quiet(ctx), req),
    finish: (ctx, ...rest) => inner.finish(quiet(ctx), ...rest),
  };
}

export const moneyLine = (usedInr: number, limitInr: number): string => `₹${usedInr} of ₹${limitInr} (list price; your subscription, nothing is billed)`;

const STEP_NAMES: Readonly<Record<string, string>> = { treatment: "Research and plan", look: "Sample frames", build: "Drawing and sound", "render and check": "Render and checks", fix: "Fix round", "stopped run": "A run that was cut off" };

export function costByStep(rows: readonly ReportRow[], rate: number): Array<{ label: string; inr: number; minutes: number }> {
  const by = new Map<string, { usd: number; minutes: number }>();
  for (const r of rows) {
    const label = STEP_NAMES[r.step] ?? r.step;
    const have = by.get(label) ?? { usd: 0, minutes: 0 };
    by.set(label, { usd: have.usd + r.usd, minutes: have.minutes + r.minutes });
  }
  return [...by].map(([label, v]) => ({ label, inr: Math.round(v.usd * rate), minutes: Math.round(v.minutes) }));
}

/** True when this error is the stop of the limit the film has now. After "Allow more" the old stop no longer counts. */
export const stoppedByLimit = (error: string | null, limitInr: number): boolean => error?.includes(`over its ₹${limitInr} limit`) === true;
