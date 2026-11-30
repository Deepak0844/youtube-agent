import Link from "next/link";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { Suspense } from "react";
import { requireOwner } from "@/lib/auth/require-owner";
import { formatIst } from "@/server/core/display-format";
import { loadCalendar } from "@/server/db/calendar-data";
import { getPool } from "@/server/db/pool";
import { UploadList } from "./calendar-parts";

export const metadata = { title: "Calendar" };

// Calendar: read only. Settings change on /settings/schedule. requireOwner() reads the cookie, so it runs inside <Suspense> (cacheComponents).
export default function CalendarPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned />
    </Suspense>
  );
}

const card = "flex min-w-0 flex-col gap-3 rounded-card border border-border bg-surface p-pad";
const link = "text-body font-medium underline underline-offset-2";

async function Owned() {
  await requireOwner();
  const d = await loadCalendar(getPool());
  return (
    <div className="grid min-w-0 gap-layout xl:grid-cols-2 xl:items-start">
      <header className="xl:col-span-2">
        <h1 className="text-page-title font-semibold tracking-tight">Calendar</h1>
        <p className="mt-2 max-w-prose text-body text-muted">
          What is planned and what ran. This page only shows things; to change a setting go to{" "}
          <Link href="/settings/schedule" className={link}>Settings, Schedule</Link>. All times are India time (IST).
        </p>
      </header>

      <section aria-labelledby="runs-h" className={card}>
        <h2 id="runs-h" className="text-title font-semibold">Recent scheduler activity</h2>
        {d.runs.length === 0 ? (
          <p className="m-0 text-body text-muted">Nothing has run yet.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {d.runs.map((r) => (
              <li key={`${r.job}-${r.runKey}`} className="min-w-0 text-body [overflow-wrap:anywhere]" data-testid="run-row">
                <span className="font-medium">{r.job}</span> · {formatIst(r.startedAt)} · {r.status}
                {r.message ? <span className="text-muted"> · {r.message}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="ideas-h" className={card}>
        <h2 id="ideas-h" className="text-title font-semibold">Idea backlog</h2>
        {d.ideas.length === 0 ? (
          <p className="m-0 text-body text-muted">No proposed ideas.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {d.ideas.map((i) => (
              <li key={i.id} className="min-w-0 text-body [overflow-wrap:anywhere]" data-testid="idea-row">
                <span className="font-medium">{i.topic}</span> <span className="text-muted">· score {i.score}</span>
              </li>
            ))}
          </ul>
        )}
        <Link href="/ideas" className={link}>Open all ideas</Link>
      </section>

      <section aria-labelledby="queue-h" className={card}>
        <h2 id="queue-h" className="text-title font-semibold">Upload queue</h2>
        <UploadList rows={d.queue} empty="Nothing is waiting to upload." />
      </section>

      <section aria-labelledby="up-h" className={card}>
        <h2 id="up-h" className="text-title font-semibold">Uploaded</h2>
        <UploadList rows={d.uploaded} empty="Nothing uploaded yet." />
      </section>
    </div>
  );
}
