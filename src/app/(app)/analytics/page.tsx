import { Suspense } from "react";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { requireOwner } from "@/lib/auth/require-owner";
import { MIN_SHORTS_FOR_SIGNAL } from "@/server/core/analytics";
import { loadAnalytics, type AnalyticsRow, type ChannelSubs } from "@/server/db/analytics";
import { getPool } from "@/server/db/pool";
import { ColumnChart, LineChart } from "@/ui/charts/studio-charts";
import { Pill } from "@/ui/primitives/pill";
import { Cell, DataHead, DataRow, DataTable, HeadCell } from "@/ui/states/data-table";
import { Insights } from "./insights";
import { PullForm } from "./pull-form";
import { TitleTests } from "./title-tests";

export const metadata = { title: "Analytics" };

export default function AnalyticsPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned />
    </Suspense>
  );
}

const int = new Intl.NumberFormat("en-IN");
const count = (v: number | null) => (v === null ? "—" : int.format(v));
const pct = (v: number | null, digits = 0) => (v === null ? "—" : `${v.toFixed(digits)}%`);
const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(micro > 0 && micro < 10_000 ? 4 : 2)}`;
const compact = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)}k` : String(v));
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const signed = (v: number) => `${v > 0 ? "+" : ""}${int.format(v)}`;

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 bg-surface p-pad">
      <dt className="text-small text-muted">{label}</dt>
      <dd className="m-0 flex flex-col gap-1">
        <span className="text-kpi font-semibold leading-none tracking-tight tabular-nums">{value}</span>
        {sub ? <span className="text-small tabular-nums text-faint">{sub}</span> : null}
      </dd>
    </div>
  );
}

function Subscribers({ channels }: { channels: ChannelSubs[] }) {
  return (
    <section aria-labelledby="subs-title" data-testid="analytics-subscribers" className="flex min-w-0 flex-col gap-3 rounded-card border border-border bg-surface p-pad xl:col-span-2">
      <h2 id="subs-title" className="m-0 text-section font-semibold">Subscribers by channel</h2>
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(280px,100%),1fr))] gap-4 p-0">
        {channels.map((c) => (
          <li key={c.channelId} className="flex min-w-0 flex-col gap-1 border-b border-border pb-3 last:border-0 sm:border-0 sm:pb-0">
            <span className="truncate text-body font-medium">{c.title}</span>
            <span className="text-small tabular-nums text-muted">
              +{count(c.gained)} gained · -{count(c.lost)} lost · Net {c.gained === null || c.lost === null ? "—" : signed(c.gained - c.lost)}
            </span>
            <span className="text-small text-faint">{shortDay(c.startDay)} – {shortDay(c.endDay)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Row({ r }: { r: AnalyticsRow }) {
  return (
    <DataRow data-testid="analytics-row">
      <Cell className="max-w-0 w-[34%]">
        <span className="block truncate font-medium text-text" title={r.topic}>{r.topic}</span>
        <span className="block truncate text-small text-muted">{r.channelTitle ?? "No channel"}</span>
      </Cell>
      <Cell>
        {r.error ? (
          <Pill tone="warning" title={r.error}>Pull error</Pill>
        ) : r.pulledAtIst ? (
          <Pill tone="positive">Synced</Pill>
        ) : (
          <Pill tone="neutral">Pending</Pill>
        )}
      </Cell>
      <Cell className="text-right tabular-nums">{count(r.views)}</Cell>
      <Cell className="text-right tabular-nums max-sm:hidden">{count(r.likes)}</Cell>
      <Cell className="text-right tabular-nums">{pct(r.avgViewPct, 1)}</Cell>
      <Cell className="text-right tabular-nums max-md:hidden">{r.retentionAt10 === null ? "—" : pct(r.retentionAt10 * 100)}</Cell>
      <Cell className="text-muted max-lg:hidden">
        {r.biggestDropBeat ? `${r.biggestDropBeat} (-${pct((r.biggestDrop ?? 0) * 100)})` : r.hasCurve ? "—" : "No curve"}
      </Cell>
      <Cell className="text-right tabular-nums">{usd(r.spendMicroUsd)}</Cell>
    </DataRow>
  );
}

async function Owned() {
  await requireOwner();
  const view = await loadAnalytics(getPool());
  const rowsWithViews = view.rows.filter((r) => r.views !== null);
  const totalViews = rowsWithViews.reduce((s, r) => s + (r.views ?? 0), 0);
  const totalSpend = view.rows.reduce((s, r) => s + r.spendMicroUsd, 0);
  const avgViewedRows = view.rows.filter((r) => r.avgViewPct !== null);
  const avgViewed = avgViewedRows.length ? avgViewedRows.reduce((s, r) => s + (r.avgViewPct ?? 0), 0) / avgViewedRows.length : null;
  const netSubs = view.channels.reduce((s, c) => s + ((c.gained ?? 0) - (c.lost ?? 0)), 0);
  const newestPull = view.rows.find((r) => r.pulledAtIst)?.pulledAtIst ?? null;

  const recentVideos = view.rows.slice(0, 10).reverse();
  const retRows = recentVideos.filter((r) => r.avgViewPct !== null);

  return (
    <div className="grid min-w-0 gap-layout xl:grid-cols-2 xl:items-start">
      <header className="flex flex-wrap items-end justify-between gap-4 xl:col-span-2">
        <div className="flex flex-col gap-1">
          <h1 className="text-page-title font-semibold tracking-tight">Analytics</h1>
          <p className="m-0 text-body text-muted">
            {newestPull ? `Last synced ${newestPull} IST · read-only` : "Published video performance · read-only"}
          </p>
        </div>
        <PullForm />
      </header>

      <dl className="m-0 grid min-w-0 grid-cols-2 gap-px overflow-hidden rounded-card border border-border bg-border sm:grid-cols-4 xl:col-span-2">
        <Kpi label="Total views" value={int.format(totalViews)} sub={`${rowsWithViews.length} videos tracked`} />
        <Kpi label="Avg viewed" value={avgViewed === null ? "—" : `${avgViewed.toFixed(1)}%`} sub={`${view.shortsWithCurve} retention curves`} />
        <Kpi label="Net subscribers" value={view.channels.length ? signed(netSubs) : "—"} sub={`${view.channels.length} connected channel${view.channels.length === 1 ? "" : "s"}`} />
        <Kpi label="Total spend" value={usd(totalSpend)} sub={totalViews > 0 ? `${usd(Math.round((totalSpend / totalViews) * 1000))} / 1k views` : "across uploads"} />
      </dl>

      {view.noise && view.rows.length > 0 ? (
        <p role="note" data-testid="noise-note" className="m-0 rounded-card bg-pill-warning-bg px-pad py-3 text-body text-pill-warning-ink xl:col-span-2">
          {view.shortsWithCurve} of {MIN_SHORTS_FOR_SIGNAL} shorts have retention curves; treat drop-off signals cautiously.
        </p>
      ) : null}

      <section aria-label="Views by recent video" className="flex min-w-0 flex-col gap-3 rounded-card border border-border bg-surface p-pad">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="m-0 text-section font-semibold">Views per video</h2>
          <span className="text-small tabular-nums text-muted">Latest {recentVideos.length}</span>
        </div>
        {recentVideos.length === 0 ? (
          <p className="m-0 rounded-control border border-dashed border-border p-pad text-body text-muted">No uploaded videos yet.</p>
        ) : (
          <ColumnChart
            ariaLabel="Views per recent uploaded video"
            data={recentVideos.map((r, i) => ({
              label: `#${i + 1}`,
              value: r.views ?? 0,
              hint: `${r.topic}: ${count(r.views)} views`,
            }))}
            formatTick={compact}
          />
        )}
      </section>

      <section aria-label="Average view percentage" className="flex min-w-0 flex-col gap-3 rounded-card border border-border bg-surface p-pad">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="m-0 text-section font-semibold">Avg % viewed</h2>
          <span className="text-small text-muted">Target 60%</span>
        </div>
        {retRows.length === 0 ? (
          <p className="m-0 rounded-control border border-dashed border-border p-pad text-body text-muted">Waiting for view percentage data.</p>
        ) : (
          <LineChart
            ariaLabel="Average percentage viewed across recent videos"
            fixedMax={100}
            targetValue={60}
            targetLabel="60%"
            data={retRows.map((r, i) => ({
              label: `#${i + 1}`,
              value: r.avgViewPct ?? 0,
              hint: `${r.topic}: ${pct(r.avgViewPct, 1)}`,
            }))}
            formatTick={(v) => `${v}%`}
          />
        )}
      </section>

      {view.channels.length > 0 ? <Subscribers channels={view.channels} /> : null}

      <section aria-label="Video performance" className="flex min-w-0 flex-col gap-3 xl:col-span-2">
        {view.rows.length === 0 ? (
          <p className="m-0 rounded-card border border-dashed border-border p-pad text-body text-muted">No uploaded videos yet.</p>
        ) : (
          <DataTable>
            <caption className="sr-only">Published video analytics</caption>
            <DataHead>
              <HeadCell>Video</HeadCell>
              <HeadCell>Status</HeadCell>
              <HeadCell className="text-right">Views</HeadCell>
              <HeadCell className="text-right max-sm:hidden">Likes</HeadCell>
              <HeadCell className="text-right">Avg %</HeadCell>
              <HeadCell className="text-right max-md:hidden">10% ret.</HeadCell>
              <HeadCell className="max-lg:hidden">Drop beat</HeadCell>
              <HeadCell className="text-right">Spend</HeadCell>
            </DataHead>
            <tbody>
              {view.rows.map((r) => (
                <Row key={r.videoId} r={r} />
              ))}
            </tbody>
          </DataTable>
        )}
      </section>

      <Insights />
      <TitleTests />
    </div>
  );
}
