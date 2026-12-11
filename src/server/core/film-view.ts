import { OBJECT_NAME } from "@/server/mango/model-file";
import { fmtDuration } from "@/server/core/video-page-view";
import { istTime } from "@/server/engine/limit";
import type { ReportRow } from "@/server/mango/steps";

// What a Mango film shows while it is made: step names, progress, time left (IST) and money. Pure: no IO.

/** The object names in a stored body. Only names our own steps make: they go into file paths and onto the page. */
export const objectNames = (v: unknown): string[] => (Array.isArray(v) ? v.filter((n): n is string => typeof n === "string" && OBJECT_NAME.test(n)) : []);

export const FILM_STEP_LABELS = { draft: "Research and plan", look: "Test pictures", render: "Make the film", qa: "Check" } as const;
export const FILM_STEP_VERBS = { draft: "Researching and planning", look: "Making test pictures", render: "Making the film", qa: "Checking quality" } as const;

/** Until three films have been timed: the terminal's film took 24 minutes; both paid runs spent about 3 of theirs on research and plan. */
export const BASELINE_MS = { draft: 3 * 60_000, look: 12 * 60_000, render: 21 * 60_000 } as const;
const TIMED_FILMS = 3;

export function filmEta(a: { step: keyof typeof BASELINE_MS; startedAt: number; now: number; pastMs: readonly number[]; film3d?: boolean }): string {
  // A 3D render takes as long as its scene is heavy: the line under the bar says when, once frames are being drawn.
  if (a.film3d && a.step === "render") return "the long render takes about 45 to 80 minutes";
  const sorted = [...a.pastMs].sort((x, y) => x - y);
  const usual = sorted.length >= TIMED_FILMS ? sorted[sorted.length >> 1]! : BASELINE_MS[a.step];
  const left = usual - (a.now - a.startedAt);
  if (left <= 0) return "taking longer than usual";
  return `about ${fmtDuration(left)} left, ready around ${istTime(new Date(a.now + left), new Date(a.now))} IST`;
}

/** Where each mark of the film step stands, of 100. The AI's work cannot be measured exactly, so the page says "about". */
const VOICE = [5, 15] as const;
const WRITING = { from: 15, to: 24, chars: 60_000 } as const; // a film's drawing code is about this long
const MARKS: Readonly<Record<string, number>> = { "page written": 25, "first frames": 35, "contact sheet pass": 50, "readcheck pass": 60, "sound pass": 68, "film done": 72 };
const CHECKS_END = 74;
const RENDER = [75, 97] as const;
/** What the AI's own tools say about where the film stands: seen by the app, whether or not the AI reports anything. */
const TOOLS: Readonly<Record<string, readonly [number, string]>> = {
  events: [35, "Timing the film"],
  still: [35, "Looking at frames of the film"],
  contact_sheet: [50, "Looking at frames of the film"],
  readcheck: [60, "Checking that the on-screen text can be read"],
  sound_check: [68, "Checking the sound"],
  object_check: [35, "Checking a new object"],
};

const STEP_NOTES: Readonly<Record<string, string>> = {
  treatment: "The AI is researching and planning the film",
  look: "The AI is making test pictures",
  build: "The AI is drawing the film and its sound; this can be quiet for 10 minutes or more",
  "render and check": "The AI is rendering and checking the film",
  fix: "The AI is fixing what the checks found",
  change: "The AI is making the changes you asked for",
  review: "A second AI is checking that the pictures show what is said",
};

export interface FilmProgress {
  voice(line: number, of: number): void;
  /** The characters one reply of the AI has written so far, as it streams. */
  writing(reply: string, chars: number): void;
  /** The AI started one of the film's tools. */
  tool(name: string): void;
  milestone(name: string): void;
  /** An AI step has started: says so right away, so a long quiet stretch before its first output does not look like a hang. */
  step(name: string): void;
  /** The final video render's own 0 to 100, with when it will be ready if the renderer can tell. */
  render(percent: number, ready?: string): void;
}

/** Progress that only rises and stays under 100 until the step really ends, with a line saying what is happening now. */
export function createFilmProgress(write: (percent: number, note: string) => void): FilmProgress {
  let last = 0;
  let said = "";
  const replies = new Map<string, number>();
  const at = (p: number, note: string) => {
    const next = Math.max(last, Math.min(99, Math.round(p)));
    if (next === 0 || (next === last && note === said)) return;
    last = next;
    said = note;
    write(next, note);
  };
  const share = ([from, to]: readonly [number, number], part: number) => from + (to - from) * Math.max(0, Math.min(1, part));
  return {
    voice: (line, of) => at(share(VOICE, of > 0 ? line / of : 0), `Recording the voice: line ${Math.min(line + 1, of)} of ${of}`),
    writing(reply, chars) {
      replies.set(reply, Math.max(chars, replies.get(reply) ?? 0));
      const total = Math.floor([...replies.values()].reduce((a, n) => a + n, 0) / 1000) * 1000;
      if (total > 0) at(share([WRITING.from, WRITING.to], total / WRITING.chars), `The AI is working: about ${total.toLocaleString("en-IN")} characters written so far`);
    },
    tool(name) {
      const t = Object.hasOwn(TOOLS, name) ? TOOLS[name]! : null;
      if (t) at(Math.max(t[0], Math.min(CHECKS_END, last + 1)), t[1]); // each further check still moves the bar a step
    },
    step: (name) => {
      const note = Object.hasOwn(STEP_NOTES, name) ? STEP_NOTES[name]! : "The AI is working";
      at(name === "treatment" || name === "look" ? last : VOICE[1], note); // the voice comes first, so later steps start at its end
    },
    milestone: (name) => {
      const mark = Object.hasOwn(MARKS, name) ? MARKS[name]! : 0;
      if (mark > last) at(mark, name === "film done" ? "The AI has finished; the studio now renders and checks the film" : said);
    },
    render: (percent, ready) => at(share(RENDER, percent / 100), `Rendering the final video: ${Math.round(Math.max(0, Math.min(100, percent)))}%${ready ? `, ${ready}` : ""}`),
  };
}

interface Reporting {
  progress?(percent: number, note?: string): void;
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
    run: (ctx, req) => inner.run(req.job.kind === "video" ? { ...ctx, progress: (p: number, note?: string) => progress.render(p, note) } : quiet(ctx), req),
    finish: (ctx, ...rest) => inner.finish(quiet(ctx), ...rest),
  };
}

export const moneyLine = (usedInr: number, limitInr: number): string => `₹${usedInr} of ₹${limitInr} (list price; your subscription, nothing is billed)`;

const STEP_NAMES: Readonly<Record<string, string>> = { treatment: "Research and plan", look: "Test pictures", build: "Drawing and sound", "render and check": "Render and checks", fix: "Fix round", "stopped run": "A run that was cut off" };

export function costByStep(rows: readonly ReportRow[], rate: number): Array<{ label: string; inr: number; minutes: number }> {
  const by = new Map<string, { usd: number; minutes: number }>();
  for (const r of rows) {
    const label = STEP_NAMES[r.step] ?? r.step;
    const have = by.get(label) ?? { usd: 0, minutes: 0 };
    by.set(label, { usd: have.usd + r.usd, minutes: have.minutes + r.minutes });
  }
  return [...by].map(([label, v]) => ({ label, inr: Math.round(v.usd * rate), minutes: Math.round(v.minutes) }));
}

/** A film's money used, in whole rupees: the live figure of a run, or the saved total if that is higher. */
export const filmUsedInr = (liveUsd: number, spentUsd: number, rate: number): number => Math.round(Math.max(liveUsd, spentUsd) * rate);

/**
 * The limit "Allow more" gives. The step is added to what is already used when that is past the limit (the reply that hit
 * the stop can go far over it), so there is always that much room. `usedInr` includes what reopening the film's chat can cost.
 */
export const nextFilmLimit = (limitInr: number, usedInr: number, addInr: number): number => Math.max(limitInr, usedInr) + addInr;

/** Claude keeps a saved film session cheap to continue for one hour after its last reply. */
const FILM_MEMORY_MS = 60 * 60_000;

/** What the owner needs before spending: by when to act, or that the hour is over. Null before the film's first AI run. */
export function memoryNote(lastRunEnd: Date | null, now: Date, act: string): string | null {
  if (!lastRunEnd) return null;
  const until = new Date(lastRunEnd.getTime() + FILM_MEMORY_MS);
  const cost = "(it was about ₹100 late in one film)";
  if (now >= until) return `The AI's one-hour memory of this film ended at ${istTime(until, now)} IST, so the next step will first cost more ${cost}.`;
  return `${act} before ${istTime(until, now)} IST if you can: the AI keeps this film's work in memory for one hour. Later, the next step first costs more ${cost}.`;
}

/** True when this error is the stop of the limit the film has now. After "Allow more" the old stop no longer counts. */
export const stoppedByLimit = (error: string | null, limitInr: number): boolean => error?.includes(`over its ₹${limitInr} limit`) === true;
