// Pure rules for Instagram posts: when a post runs, is missed or is blocked; schedule input; login refresh. No IO.
// Times are IST (UTC+5:30, no daylight saving). Every Instagram post is public, so anything unclear does NOT run.

export const MISSED_AFTER_MS = 10 * 60_000;
export const REFRESH_WHEN_LEFT_MS = 10 * 24 * 3600_000;
export const READY_WAIT_MAX_MS = 20 * 60_000;
/** The upload may take up to 60 min and Instagram's processing up to 20 more; Meta may fetch the files any time in that window.
 * The link is closed as soon as the post ends, so this cap only matters for a post that hangs. */
export const TUNNEL_MAX_MS = 60 * 60_000 + READY_WAIT_MAX_MS + 5 * 60_000;
export const SCHEDULE_MAX_AHEAD_MS = 60 * 24 * 3600_000;
const IST_OFFSET_MS = 5.5 * 3600_000;

export type DueDecision = { run: true } | { run: false; becomes: "missed" | "blocked"; reason: string } | { run: false; becomes: null };
export interface AcctState { status: "ok" | "reconnect"; token_expires_at: Date; username: string }

export function dueDecision(p: { state: string; due_at: Date }, acct: AcctState, now: Date): DueDecision {
  if (p.state !== "scheduled" || p.due_at.getTime() > now.getTime()) return { run: false, becomes: null };
  if (now.getTime() - p.due_at.getTime() > MISSED_AFTER_MS) {
    return { run: false, becomes: "missed", reason: "The app was not running at the scheduled time. Post now or pick a new time." };
  }
  if (acct.status !== "ok" || acct.token_expires_at.getTime() <= now.getTime()) {
    return { run: false, becomes: "blocked", reason: `Reconnect @${acct.username} in Settings` };
  }
  return { run: true };
}

const INPUT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** A datetime-local value ("2026-12-05T18:00") read as IST, or null when it is not a real date and time. */
export function istInputToDate(v: string): Date | null {
  const m = INPUT_RE.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const utc = Date.UTC(y, mo - 1, d, h, mi);
  const back = new Date(utc);
  if (back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || h > 23 || mi > 59) return null;
  return new Date(utc - IST_OFFSET_MS);
}

export function scheduleProblem(dueAtIst: string, now: Date): string | null {
  const at = istInputToDate(dueAtIst);
  if (!at) return "Pick a date and time.";
  if (at.getTime() <= now.getTime()) return "That time is already past. Pick a later time.";
  if (at.getTime() - now.getTime() > SCHEDULE_MAX_AHEAD_MS) return "Pick a time within the next 60 days.";
  return null;
}

export const refreshDue = (acct: { token_expires_at: Date }, now: Date): boolean => acct.token_expires_at.getTime() - now.getTime() < REFRESH_WHEN_LEFT_MS;

export const confirmText = (username: string): string => `This posts publicly to @${username}. It cannot be made private.`;
