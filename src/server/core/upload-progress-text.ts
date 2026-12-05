// Plain words for where a YouTube upload stands (Queue page and video page). Pure: the caller passes the clock.

/** How often the screens look again while an upload runs (progress sends no live event). */
export const LIVE_REFRESH_MS = 3_000;

export interface ProgressRow {
  status: "publish_approved" | "uploading" | "uploaded" | "upload_failed";
  bytesSent: number;
  bytesTotal: number | null;
  speedBps: number | null;
  etaSec: number | null;
  retryUntil: string | null;
  unclear: boolean;
  canContinue: boolean;
}

export function formatSpeed(bps: number): string {
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
  if (bps >= 1024) return `${Math.round(bps / 1024)} KB/s`;
  return "under 1 KB/s";
}

export function formatEta(sec: number): string {
  return sec < 60 ? "under a minute" : `${Math.round(sec / 60)} min`;
}

const pctOf = (r: ProgressRow): number | null => (r.bytesTotal && r.bytesTotal > 0 ? Math.min(100, Math.floor((r.bytesSent / r.bytesTotal) * 100)) : null);

/** One line, or null when there is nothing to say about progress. */
export function progressLine(r: ProgressRow, now: number): string | null {
  const pct = pctOf(r);
  if (r.status === "uploading") {
    const until = r.retryUntil === null ? NaN : Date.parse(r.retryUntil);
    if (Number.isFinite(until) && until > now) {
      return `Internet trouble - trying again (${Math.ceil((until - now) / 60_000)} min left)${pct === null ? "" : ` · ${pct}% kept`}`;
    }
    if (pct === null) return "Uploading";
    const parts = [`Uploading · ${pct}%`];
    if (r.speedBps !== null) parts.push(formatSpeed(r.speedBps));
    if (r.speedBps !== null && r.etaSec !== null) parts.push(`about ${formatEta(r.etaSec)} left`);
    return parts.join(" · ");
  }
  if (r.status === "upload_failed" && r.unclear && r.canContinue && pct !== null) return `About ${pct}% was sent.`;
  return null;
}
