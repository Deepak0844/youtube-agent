import { formatIst } from "@/server/core/display-format";
import Link from "next/link";
import { ChevronLeft, Inbox } from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { requireOwner } from "@/lib/auth/require-owner";
import { jobCheckers } from "./job-checkers";
import { getPool } from "@/server/db/pool";
import { loadInrRate } from "@/server/db/system-settings";
import { loadQueue } from "@/server/db/queue-data";
import { listUploads } from "@/server/db/upload-actions";
import { LIVE_REFRESH_MS } from "@/server/core/upload-progress-text";
import { Button } from "@/ui/primitives/button";
import { Pill } from "@/ui/primitives/pill";
import { cn, focusRing } from "@/ui/lib/cn";
import { EmptyState } from "@/ui/states/empty-state";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { Pagination } from "@/ui/states/pagination";
import { attentionText, gateLabel, stageLabel } from "@/server/core/home-view";
import { clampPage, pageHref, parsePage } from "@/server/core/paging";
import { parseQueueTab, pickItem } from "@/server/core/queue-inbox";
import { loadActive, loadAttention } from "@/server/db/home-data";
import { DecisionCard } from "./decision-card";
import { BreakerForm, RequeueForm } from "./forms";
import { GateCard, ageLabel } from "./gate-card";
import { LiveFeed } from "./live-feed";
import { UploadsSection } from "./uploads-section";

export const metadata = { title: "Queue" };

// The decision queue (Doc 4 /queue), as an inbox (UI redesign spec §4.3): what waits on the owner on the left, oldest
// first; the selected item on the right with its gate buttons. Selection and tab live in the URL. Reads the session and
// live rows, so it sits inside <Suspense>. Each card renders the hash and content versions it was built from and posts
// them back; the actions compare them with the live state.
export default function Queue({ searchParams }: PageProps<"/queue">) {
  return (
    <Suspense fallback={<PageSkeleton variant="inbox" />}>
      <Owned searchParams={searchParams} />
    </Suspense>
  );
}

const one = (v: unknown) => (typeof v === "string" ? v : undefined);

async function Owned({ searchParams }: Pick<PageProps<"/queue">, "searchParams">) {
  await requireOwner();
  const sp = await searchParams;
  const tab = parseQueueTab(sp.tab);
  const q = await loadQueue(getPool(), new Set(Object.keys(jobCheckers())));
  // The starter shows only when the opt-in is set AND the database guard agrees (throwaway database, no provider key).
  const uploads = await listUploads(getPool());
  const rate = await loadInrRate(getPool());
  const running = await loadActive(getPool(), 100).catch(() => []);
  const failed = (await loadAttention(getPool(), 100).catch(() => ({ rows: [] }))).rows.filter((r) => r.kind === "failed_stage" || r.kind === "upload_failed");
  const waiting = q.items.length;
  const wanted = one(sp.item);
  const selected = tab === "needs" ? pickItem(q.items, wanted) : null;
  const selectedRun = tab === "running" ? (running.find((r) => r.videoId === wanted) ?? running[0] ?? null) : null;
  const selectedFail = tab === "failed" ? (failed.find((r) => r.videoId === wanted) ?? failed[0] ?? null) : null;
  const tabHref = (t: string) => (t === "needs" ? "/queue" : `/queue?tab=${t}`);
  const listLen = tab === "needs" ? q.items.length : tab === "running" ? running.length : failed.length;
  const page = clampPage(parsePage(sp), listLen);
  const params = { tab: tab === "needs" ? undefined : tab, page: one(sp.page), size: one(sp.size) };
  const oldestSince = q.items[0]?.kind === "gate" ? q.items[0].waitingSince : null;
  const shown = <T,>(rows: T[]) => rows.slice(page.offset, page.offset + page.limit);
  const showDetailOnMobile = Boolean(wanted && (tab === "needs" || tab === "running" || tab === "failed"));
  return (
    <div className="flex min-w-0 flex-col gap-layout">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-page-title font-semibold tracking-tight">Queue</h1>
          <p data-testid="queue-count" className="m-0 text-body text-muted">
            {waiting === 0 ? "Nothing is waiting on you." : `${waiting} waiting${oldestSince ? ` · oldest ${ageLabel(oldestSince)}` : " · oldest first"}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <LiveFeed everyMs={uploads.some((u) => u.status === "uploading") ? LIVE_REFRESH_MS : undefined} />
          <span className={cn("text-small tabular-nums", q.breakers.length > 0 ? "font-medium text-pill-warning-ink" : "text-muted")}>
            Paused steps: {q.breakers.length}
          </span>
        </div>
      </header>

      {q.breakers.length > 0 ? (
        <section aria-labelledby="paused-h" className="flex flex-col gap-3 rounded-card bg-pill-warning-bg p-pad text-pill-warning-ink">
          <h2 id="paused-h" className="text-title font-semibold">Paused steps</h2>
          {q.breakers.map((b) => (
            <div key={b.stage} className="flex flex-wrap items-center justify-between gap-3">
              <p className="m-0 text-body">The {b.stage} step is paused after repeated failures. New videos wait.{b.until ? ` Try again after ${formatIst(new Date(b.until))}.` : ""}</p>
              <BreakerForm stage={b.stage} />
            </div>
          ))}
        </section>
      ) : null}

      {q.stranded.length > 0 ? (
        <section aria-labelledby="stranded-h" className="flex flex-col gap-3 rounded-card border border-border bg-surface p-pad">
          <h2 id="stranded-h" className="text-title font-semibold">Approved, not yet uploading</h2>
          <p className="m-0 text-body text-muted">These were approved to publish but the uploader has not picked them up. Sending again is safe: an upload still happens only once.</p>
          {q.stranded.map((u) => (
            <div key={u.uploadId} className="flex flex-wrap items-center justify-between gap-3">
              <p className="m-0 min-w-0 text-body [overflow-wrap:anywhere]">{u.topic} <Pill tone="neutral">approved {ageLabel(u.approvedAt)} ago</Pill></p>
              <RequeueForm uploadId={u.uploadId} topic={u.topic} />
            </div>
          ))}
        </section>
      ) : null}

      <div className="grid min-w-0 gap-layout md:grid-cols-[340px_minmax(0,1fr)] md:items-stretch">
        <section aria-label="Waiting on you" className={cn("flex min-w-0 flex-col overflow-hidden rounded-card border border-border bg-surface md:min-h-[640px]", showDetailOnMobile && "max-md:hidden")}>
          <nav aria-label="Queue tabs" className="border-b border-rule bg-surface p-2">
            <div className="flex items-center gap-1 rounded-control bg-ground p-1">
              {([["needs", "Needs you", waiting], ["running", "Running", running.length], ["failed", "Failed", failed.length]] as const).map(([t, label, n]) => (
                <Link key={t} href={tabHref(t)} aria-current={tab === t ? "page" : undefined} className={cn("flex min-h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-control px-2.5 text-small transition-colors sm:min-h-8", tab === t ? "border border-border bg-surface font-medium text-text" : "text-muted hover:text-text", focusRing)}>
                  <span>{label}</span>
                  <span className="tabular-nums text-faint">{n}</span>
                </Link>
              ))}
            </div>
          </nav>
          {tab === "needs" && (q.items.length === 0 ? (
            <EmptyState icon={Inbox} title="Nothing is waiting on you" body="Items needing review appear here, oldest first." className="m-3 border-0" />
          ) : (
            <ul className="m-0 flex list-none flex-col p-0">
              {shown(q.items).map((item) => (
                <ListRow
                  key={`${item.videoId}-${item.kind}`}
                  href={`/queue?item=${encodeURIComponent(item.videoId)}`}
                  on={selected?.videoId === item.videoId}
                  topic={item.topic}
                  lang={item.language}
                  format={item.format === "long" ? "Long" : "Short"}
                  age={item.kind === "gate" ? ageLabel(item.waitingSince) : undefined}
                  pill={item.kind === "gate" ? <Pill tone={item.gate === "cost" ? "info" : "warning"}>{gateLabel(item.gate)}</Pill> : <Pill tone="negative">Needs your decision</Pill>}
                />
              ))}
            </ul>
          ))}
          {tab === "running" && (running.length === 0 ? (
            <EmptyState icon={Inbox} title="Nothing is running right now" className="m-3 border-0" />
          ) : (
            <ul className="m-0 flex list-none flex-col p-0">
              {shown(running).map((r) => (
                <ListRow key={`${r.videoId}-${r.stage}`} href={`/queue?tab=running&item=${encodeURIComponent(r.videoId)}`} on={selectedRun?.videoId === r.videoId} topic={r.topic} lang={r.language} format={stageLabel(r.stage)} pill={<Pill tone="neutral">Running</Pill>} />
              ))}
            </ul>
          ))}
          {tab === "failed" && (failed.length === 0 ? (
            <EmptyState icon={Inbox} title="Nothing has failed" className="m-3 border-0" />
          ) : (
            <ul className="m-0 flex list-none flex-col p-0">
              {shown(failed).map((r) => (
                <ListRow key={`${r.videoId}-${r.kind}-${r.stage}`} href={`/queue?tab=failed&item=${encodeURIComponent(r.videoId)}`} on={selectedFail?.videoId === r.videoId} topic={r.topic} lang="en" format={attentionText(r).text} pill={<Pill tone="negative">Failed</Pill>} />
              ))}
            </ul>
          ))}
          {listLen > 25 && (
            <div className="border-t border-border p-3">
              <Pagination page={page.page} size={page.size} total={listLen} hrefFor={(c) => pageHref("/queue", params, c)} />
            </div>
          )}
        </section>

        <section aria-label="Selected item" className={cn("flex min-w-0 flex-col", !showDetailOnMobile && "max-md:hidden")}>
          {showDetailOnMobile ? (
            <Link href={tabHref(tab)} className="mb-3 inline-flex items-center gap-1 text-body text-muted hover:text-text md:hidden">
              <ChevronLeft size={14} aria-hidden /> Back to list
            </Link>
          ) : null}
          {tab === "needs" ? (
            selected === null ? (
              waiting === 0 && !wanted ? null : (
                <EmptyState
                  icon={Inbox}
                  title={waiting === 0 ? "Nothing else is waiting on you" : "This one is done"}
                  body={waiting === 0 ? "New approvals appear here automatically." : "Pick another item from the list."}
                  className="md:min-h-[640px]"
                />
              )
            ) : selected.kind === "gate" ? (
              <GateCard key={`${selected.videoId}-${selected.gate}`} item={selected} index={0} rate={rate} />
            ) : (
              <DecisionCard key={`${selected.videoId}-decision`} item={selected} />
            )
          ) : tab === "running" ? (
            selectedRun ? (
              <article className="flex flex-col gap-4 rounded-card border border-border bg-surface p-pad md:min-h-[640px]">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-rule pb-4">
                  <div className="flex min-w-0 flex-col gap-1">
                    <h2 lang={selectedRun.language} className="m-0 text-title font-semibold [overflow-wrap:anywhere]">{selectedRun.topic}</h2>
                    <p className="m-0 text-small text-muted">{stageLabel(selectedRun.stage)} · started {ageLabel(new Date(selectedRun.since).toISOString())} ago</p>
                  </div>
                  <Pill tone="neutral">Running</Pill>
                </div>
                <div>
                  <Button asChild><Link href={`/videos/${selectedRun.videoId}`}>Open video →</Link></Button>
                </div>
              </article>
            ) : (
              <EmptyState icon={Inbox} title="Nothing is running" body="Active jobs appear here." className="md:min-h-[640px]" />
            )
          ) : selectedFail ? (
            <article className="flex flex-col gap-4 rounded-card border border-border bg-surface p-pad md:min-h-[640px]">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-rule pb-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <h2 className="m-0 text-title font-semibold [overflow-wrap:anywhere]">{selectedFail.topic}</h2>
                  <p className="m-0 text-small text-muted">{attentionText(selectedFail).text}</p>
                </div>
                <Pill tone="negative">Failed</Pill>
              </div>
              <div>
                <Button asChild><Link href={`/videos/${selectedFail.videoId}`}>Inspect & retry →</Link></Button>
              </div>
            </article>
          ) : (
            <EmptyState icon={Inbox} title="Nothing has failed" body="Failed steps or uploads appear here." className="md:min-h-[640px]" />
          )}
        </section>
      </div>

      <UploadsSection rows={uploads} />
    </div>
  );
}

function ListRow({ href, on, topic, lang, format, age, pill }: { href: string; on?: boolean; topic: string; lang: string; format: string; age?: string; pill: ReactNode }) {
  return (
    <li className="border-b border-rule last:border-0">
      <Link href={href} aria-current={on ? "true" : undefined} className={cn("flex min-w-0 flex-col gap-2 px-3.5 py-3 transition-colors hover:bg-raised/60", on && "relative bg-raised before:absolute before:inset-y-2 before:left-1 before:w-0.5 before:rounded-full before:bg-text before:content-['']", focusRing)}>
        <span lang={lang} title={topic} className="min-w-0 truncate text-body font-medium text-text">{topic}</span>
        <span className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="rounded-control border border-border bg-page px-1.5 py-0.5 text-small text-muted">{format}</span>
            {pill}
          </span>
          {age ? <span className="shrink-0 text-small tabular-nums text-faint">{age}</span> : null}
        </span>
      </Link>
    </li>
  );
}
