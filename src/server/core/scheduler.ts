import { z } from "zod";
import { researchDue, type ResearchState } from "./idea-research";
import { isoWeek } from "./insights";

// Scheduler settings (Phase 6, parity with the old agent/scheduler.py DEFAULTS) and the pure "what is due now" rule. No IO.
// Hours are IST (Asia/Kolkata, UTC+5:30, no daylight saving), the zone the app shows everywhere. weekly_day: 0 = Monday ... 6 = Sunday.
const hour = z.number().int().min(0).max(23);

// Overnight drafting was removed (it made a removed video type). A value saved before that still has its keys: they are dropped,
// so the rest of the owner's schedule is kept instead of falling back to the defaults.
const OLD_DRAFTING_KEYS = ["enabled", "hour", "max_drafts", "max_pending", "tracks"];

export const schedulerSchema = z.preprocess(
  (v) => (typeof v === "object" && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => !OLD_DRAFTING_KEYS.includes(k))) : v),
  z
    .object({
      research: z.boolean(),
      analytics: z.boolean(), // daily analytics pull: read only, quota guarded
      weekly_review: z.boolean(),
      weekly_day: z.number().int().min(0).max(6),
      weekly_hour: hour,
      optimizer: z.boolean(),
      optimizer_hour: hour,
      competitors: z.boolean(),
    })
    .strict(),
);

export type SchedulerSettings = z.infer<typeof schedulerSchema>;

export const SCHEDULER_DEFAULTS: SchedulerSettings = {
  research: true,
  analytics: true,
  weekly_review: true,
  weekly_day: 6,
  weekly_hour: 20,
  optimizer: false,
  optimizer_hour: 22,
  competitors: true,
};

export const ANALYTICS_FROM_HOUR = 9;

export const COMPETITORS_FROM_MINUTE = 9 * 60 + 30; // 09:30 IST, after the analytics pull

export type JobName = "analytics" | "competitors" | "research" | "weekly_review" | "optimizer";
export interface DueJob {
  job: JobName;
  /** One value per run period; a job with this (job, runKey) already logged is never started again, even if it failed. */
  runKey: string;
}

const IST_OFFSET_MS = 5.5 * 3600_000;

/** Calendar date and hour in IST. */
export function istParts(now: Date): { date: string; hour: number } {
  const d = new Date(now.getTime() + IST_OFFSET_MS);
  return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours() };
}

/** `research` is the idea backlog state; without it the idea researcher is never due (the caller reads it from the database). */
export function dueJobs(s: SchedulerSettings, now: Date, research?: ResearchState & { runsToday: number }): DueJob[] {
  const { date, hour: h } = istParts(now);
  const out: DueJob[] = [];
  if (s.analytics && h >= ANALYTICS_FROM_HOUR) out.push({ job: "analytics", runKey: date });
  const minutes = h * 60 + new Date(now.getTime() + IST_OFFSET_MS).getUTCMinutes();
  if (s.competitors && minutes >= COMPETITORS_FROM_MINUTE) out.push({ job: "competitors", runKey: date });
  // Idea researcher: backlog under 5 and none in the last 20 hours; the key is the IST date plus a counter, so it can run again tomorrow.
  if (s.research && research && researchDue(research)) out.push({ job: "research", runKey: `${date}.${research.runsToday + 1}` });
  // Weekly review: the chosen IST weekday (0 = Monday) from the chosen hour, once per ISO week.
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  if (s.weekly_review && weekday === s.weekly_day && h >= s.weekly_hour) out.push({ job: "weekly_review", runKey: isoWeek(date) });
  // Optimizer: proposals only; once per IST day from its hour.
  if (s.optimizer && h >= s.optimizer_hour) out.push({ job: "optimizer", runKey: date });
  return out;
}
