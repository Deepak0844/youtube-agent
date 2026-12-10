import Link from "next/link";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { Suspense } from "react";
import { requireOwner } from "@/lib/auth/require-owner";
import { formatIst } from "@/server/core/display-format";
import { loadCalendar, type UploadLine } from "@/server/db/calendar-data";
import { getPool } from "@/server/db/pool";
import { cn } from "@/ui/lib/cn";
import { Pill } from "@/ui/primitives/pill";
import { UploadList } from "./calendar-parts";

export const metadata = { title: "Calendar" };

// Calendar: read only. Settings change on /settings/schedule.
export default function CalendarPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned />
    </Suspense>
  );
}

const card = "flex min-w-0 flex-col gap-3 rounded-card border border-border bg-surface p-pad";
const link = "text-body font-medium underline underline-offset-2";

const istDayKey = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

function weekDays(now = new Date()) {
  const istNow = new Date(now.getTime() + 5.5 * 3600_000);
  const dow = (istNow.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  const mon = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate() - dow));
  const todayKey = istDayKey(now);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(mon.getTime() + i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    return {
      key,
      dayName: new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" }).format(d),
      dayNum: d.getUTCDate(),
      today: key === todayKey,
    };
  });
}

async function Owned() {
  await requireOwner();
  const d = await loadCalendar(getPool());
  const days = weekDays();
  const byDay = new Map<string, Array<UploadLine & { done: boolean }>>();
  for (const row of [...d.uploaded.map((r) => ({ ...r, done: true })), ...d.queue.map((r) => ({ ...r, done: false }))]) {
    if (!row.at) continue;
    const k = istDayKey(new Date(row.at));
    byDay.set(k, [...(byDay.get(k) ?? []), row]);
  }

  return (
    <div className="grid min-w-0 gap-layout xl:grid-cols-2 xl:items-start">
      <header className="flex flex-wrap items-end justify-between gap-4 xl:col-span-2">
        <div className="flex flex-col gap-1">
          <h1 className="text-page-title font-semibold tracking-tight">Calendar</h1>
          <p className="m-0 text-body text-muted">
            Weekly schedule & upload timeline (IST) ·{" "}
            <Link href="/settings/schedule" className={link}>Settings, Schedule</Link>
          </p>
        </div>
      </header>

      <section aria-label="This week" className="overflow-hidden rounded-card border border-border bg-surface xl:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-pad py-2.5">
          <span className="text-section font-semibold">This week (Mon–Sun)</span>
          <span className="flex items-center gap-3 text-small text-muted">
            <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full bg-positive" />Published</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full bg-accent" />Queued</span>
          </span>
        </div>
        <div className="grid grid-cols-2 divide-x divide-y divide-border sm:grid-cols-4 lg:grid-cols-7 lg:divide-y-0">
          {days.map((day) => {
            const items = byDay.get(day.key) ?? [];
            return (
              <div key={day.key} className={cn("flex min-h-28 min-w-0 flex-col gap-2 p-3", day.today && "border-t-2 border-t-accent bg-raised/40")}>
                <div className="flex items-baseline justify-between text-small">
                  <span className={day.today ? "font-semibold text-text" : "text-muted"}>{day.dayName}</span>
                  <span className={cn("tabular-nums", day.today ? "font-semibold text-text" : "text-faint")}>{day.dayNum}</span>
                </div>
                {items.length === 0 ? (
                  <span className="text-small text-faint">—</span>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                    {items.slice(0, 3).map((item) => (
                      <li key={`${item.videoId}-${item.status}`} className="flex min-w-0 items-center gap-1.5 rounded-control border border-border bg-surface px-2 py-1 text-small">
                        <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", item.done ? "bg-positive" : "bg-accent")} />
                        <Link href={`/videos/${item.videoId}`} className="min-w-0 flex-1 truncate text-text hover:underline">
                          {item.topic}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="queue-h" className={card}>
        <h2 id="queue-h" className="text-title font-semibold">Upload queue</h2>
        <UploadList rows={d.queue} empty="Nothing waiting to upload." />
      </section>

      <section aria-labelledby="up-h" className={card}>
        <h2 id="up-h" className="text-title font-semibold">Uploaded</h2>
        <UploadList rows={d.uploaded} empty="Nothing uploaded yet." />
      </section>

      <section aria-labelledby="runs-h" className={card}>
        <h2 id="runs-h" className="text-title font-semibold">Recent scheduler activity</h2>
        {d.runs.length === 0 ? (
          <p className="m-0 text-body text-muted">No scheduler runs yet.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {d.runs.map((r) => (
              <li key={`${r.job}-${r.runKey}`} className="flex min-w-0 flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2 text-body last:border-0 last:pb-0 [overflow-wrap:anywhere]" data-testid="run-row">
                <span className="min-w-0">
                  <span className="font-medium">{r.job}</span>
                  {r.message ? <span className="text-muted"> · {r.message}</span> : null}
                </span>
                <span className="flex items-center gap-2 text-small tabular-nums text-faint">
                  <Pill tone={r.status === "failed" ? "negative" : "neutral"}>{r.status}</Pill>
                  {formatIst(r.startedAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="ideas-h" className={card}>
        <div className="flex items-center justify-between gap-2">
          <h2 id="ideas-h" className="text-title font-semibold">Idea backlog</h2>
          <Link href="/ideas" className="text-small text-muted hover:text-text">Open all ideas →</Link>
        </div>
        {d.ideas.length === 0 ? (
          <p className="m-0 text-body text-muted">No proposed ideas.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {d.ideas.map((i) => (
              <li key={i.id} className="flex min-w-0 items-baseline justify-between gap-2 border-b border-border pb-2 text-body last:border-0 last:pb-0 [overflow-wrap:anywhere]" data-testid="idea-row">
                <span className="font-medium">{i.topic}</span>
                <span className="shrink-0 text-small tabular-nums text-muted">score {i.score}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
