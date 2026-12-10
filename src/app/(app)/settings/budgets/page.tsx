import { Suspense } from "react";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { requireOwner } from "@/lib/auth/require-owner";
import { formatIst } from "@/server/core/display-format";
import { microToDollars } from "@/server/core/spend";
import { BUDGET_LABELS } from "@/server/core/settings-registry";
import { listAudit } from "@/server/db/audit";
import { listBudgetTemplates } from "@/server/db/budget-scopes";
import { getPool } from "@/server/db/pool";
import { PlanBar } from "@/ui/charts/studio-charts";
import { CapRow } from "./cap-row";

export const metadata = { title: "Budgets" };

export default function BudgetsPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned />
    </Suspense>
  );
}

const what = (scope: string): string =>
  scope.startsWith("video:") ? "this kind of video" : scope === "day" ? "a day" : scope === "month" ? "a month" : "a draft run";
const cap = (n: unknown): string => (n === null || n === undefined ? "no limit" : typeof n === "number" ? microToDollars(n) : "?");

async function Owned() {
  await requireOwner();
  const db = getPool();
  const [{ templates, today, month }, recent] = await Promise.all([listBudgetTemplates(db), listAudit(db, { eventPrefix: "budget.cap_changed", limit: 8 })]);
  const dayCap = templates.find((t) => t.scope === "day")?.capMicroUsd ?? null;
  const monthCap = templates.find((t) => t.scope === "month")?.capMicroUsd ?? null;

  return (
    <div className="grid min-w-0 gap-layout xl:grid-cols-2 xl:items-start">
      <header className="flex flex-col gap-1 xl:col-span-2">
        <h1 className="text-page-title font-semibold tracking-tight">Budgets</h1>
        <p className="m-0 text-body text-muted">
          Hard spend caps per video, day, and month ($0 stops spending). Changes apply to new runs and are audited.
        </p>
      </header>

      <section aria-labelledby="spent-h" className="flex flex-col gap-4 rounded-card border border-border bg-surface p-pad xl:col-span-2">
        <h2 id="spent-h" className="text-title font-semibold">Spending so far</h2>
        <dl className="m-0 grid gap-5 sm:grid-cols-2">
          {[
            { label: "Today", key: "today", data: today, limit: dayCap },
            { label: "This month", key: "this-month", data: month, limit: monthCap },
          ].map(({ label, key, data, limit }) => (
            <div key={key} data-testid={`spent-${key}`} className="flex flex-col gap-2">
              <dt className="sr-only">{label} (UTC)</dt>
              <dd className="m-0">
                <PlanBar
                  label={`${label} (UTC)`}
                  spent={data.spentMicroUsd}
                  reserved={data.reservedMicroUsd}
                  cap={limit}
                  summary={`${microToDollars(data.spentMicroUsd)} spent, ${microToDollars(data.reservedMicroUsd)} reserved${limit !== null ? ` / ${microToDollars(limit)}` : ""}`}
                />
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="caps-h" className="flex flex-col gap-gap">
        <h2 id="caps-h" className="sr-only">Limits</h2>
        <ul className="m-0 flex list-none flex-col gap-gap p-0">
          {templates.map((t) => {
            const l = BUDGET_LABELS[t.scope]!;
            return (
              <CapRow
                key={t.scope}
                scope={t.scope}
                title={l.title}
                note={l.note}
                capLabel={t.capMicroUsd === null ? null : microToDollars(t.capMicroUsd)}
                capInput={t.capMicroUsd === null ? "" : (t.capMicroUsd / 1_000_000).toString()}
                what={what(t.scope)}
              />
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="recent-h" className="rounded-card border border-border bg-surface p-pad">
        <h2 id="recent-h" className="text-title font-semibold">Recent changes</h2>
        {recent.rows.length === 0 ? (
          <p className="mt-2 text-body text-muted">No limit changed yet.</p>
        ) : (
          <ul className="mt-3 flex list-none flex-col gap-2 p-0">
            {recent.rows.map((r) => {
              const d = r.detail ?? {};
              const title = BUDGET_LABELS[String(d.scope)]?.title ?? "A limit";
              return (
                <li key={r.id} data-testid="budget-audit-row" className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2 text-body last:border-0 last:pb-0">
                  <span>{title}: {cap(d.oldCapMicroUsd)} to {cap(d.newCapMicroUsd)}</span>
                  <time dateTime={r.at.toISOString()} className="text-small tabular-nums text-muted">
                    {formatIst(r.at)}
                  </time>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
