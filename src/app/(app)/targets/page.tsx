import { Suspense } from "react";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { requireOwner } from "@/lib/auth/require-owner";
import { formatMoney } from "@/server/core/display-format";
import { TARGET_MIN_SAMPLE } from "@/server/core/targets";
import { getPool } from "@/server/db/pool";
import { loadInrRate } from "@/server/db/system-settings";
import { loadTargets, type TargetRow } from "@/server/db/targets";
import { BulletRow } from "@/ui/charts/studio-charts";
import { Pill } from "@/ui/primitives/pill";
import { AddTargetForm, RemoveTargetForm, RevenueForm, StartingTargetsButton } from "./target-forms";

export const metadata = { title: "Targets" };

export default function TargetsPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned />
    </Suspense>
  );
}

const STATUS = { on_track: { label: "On track", tone: "positive" as const }, behind: { label: "Behind", tone: "warning" as const }, no_data: { label: "Need data", tone: "neutral" as const } } as const;

function money(usd: number, rate: number): string {
  return formatMoney(Math.round(usd * 1e6), rate);
}
function show(t: TargetRow, v: number | null, rate: number): string {
  if (v === null) return "—";
  if (t.unit === "$") return money(v, rate);
  return `${v.toLocaleString("en-US")}${t.unit}`;
}

async function Owned() {
  await requireOwner();
  const db = getPool();
  const [v, rate] = await Promise.all([loadTargets(db), loadInrRate(db)]);
  const name = (id: string | null) => (id === null ? "All channels" : v.channels.find((c) => c.channelId === id)?.title ?? id);
  return (
    <div className="grid min-w-0 gap-layout xl:grid-cols-2 xl:items-start">
      <header className="flex flex-col gap-1 xl:col-span-2">
        <h1 className="text-page-title font-semibold tracking-tight">Targets</h1>
        <p className="m-0 text-body text-muted">
          Channel pacing against your goals (minimum sample: {TARGET_MIN_SAMPLE} shorts).
        </p>
      </header>

      <section aria-labelledby="t-h" className="flex flex-col gap-4 rounded-card border border-border bg-surface p-pad">
        <h2 id="t-h" className="text-title font-semibold">Your targets</h2>
        {v.targets.length === 0 ? (
          <p className="m-0 text-body text-muted">No targets yet.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-4 p-0">
            {v.targets.map((t) => {
              const st = STATUS[t.status];
              return (
                <li key={t.id} className="flex min-w-0 flex-col gap-2 border-b border-border pb-4 last:border-0 last:pb-0" data-testid="target-row">
                  <BulletRow
                    label={`${t.label} (${name(t.channelId)})`}
                    value={t.actual}
                    target={t.value}
                    valueText={show(t, t.actual, rate)}
                    targetText={`${t.op === ">=" ? "at least" : "at most"} ${show(t, t.value, rate)}`}
                    goodAbove={t.op === ">="}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 text-small text-muted">
                    <span className="tabular-nums">
                      {t.metric === "subscribers_per_week" ? `${t.n} channel${t.n === 1 ? "" : "s"}, last week` : `${t.n} short${t.n === 1 ? "" : "s"}`}
                    </span>
                    <span className="flex items-center gap-2">
                      <Pill tone={st.tone}>{st.label}</Pill>
                      <RemoveTargetForm id={t.id} label={t.label} />
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <StartingTargetsButton />
      </section>

      <div className="flex min-w-0 flex-col gap-layout">
        <section aria-labelledby="a-h" className="flex flex-col gap-3 rounded-card border border-border bg-surface p-pad">
          <h2 id="a-h" className="text-title font-semibold">Add or update target</h2>
          <AddTargetForm channels={v.channels} />
        </section>

        <section aria-labelledby="p-h" className="flex flex-col gap-3 rounded-card border border-border bg-surface p-pad">
          <h2 id="p-h" className="text-title font-semibold">Revenue estimate</h2>
          <RevenueForm rpmUsd={v.rpmUsd} />
          {v.estimateUsd !== null ? (
            <p className="m-0 text-body tabular-nums" data-testid="revenue-estimate">
              Est. {money(v.estimateUsd, rate)} <span className="text-small text-muted">({v.totalViews.toLocaleString("en-US")} views)</span>
            </p>
          ) : null}
        </section>
      </div>
    </div>
  );
}
