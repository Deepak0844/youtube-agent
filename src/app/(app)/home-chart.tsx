"use client";

import { useState } from "react";
import type { HomeDayPoint } from "@/server/db/home-data";
import { ColumnChart } from "@/ui/charts/studio-charts";
import { cn, focusRing } from "@/ui/lib/cn";

export function HomeSeriesChart({ points, dailyCapUsd }: { points: readonly HomeDayPoint[]; dailyCapUsd: number | null }) {
  const [metric, setMetric] = useState<"videos" | "spend">("videos");
  const totalVideos = points.reduce((s, p) => s + p.videos, 0);
  const totalSpend = points.reduce((s, p) => s + p.spendUsd, 0);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-small tabular-nums text-muted">
          {metric === "videos" ? `${totalVideos} videos in 14d` : `$${totalSpend.toFixed(2)} spent in 14d`}
        </p>
        <div role="group" aria-label="Chart metric" className="inline-flex rounded-control border border-border bg-ground p-0.5">
          {([
            ["videos", "Videos"],
            ["spend", "Spend"],
          ] as const).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setMetric(k)}
              aria-pressed={metric === k}
              className={cn(
                "min-h-7 rounded-[4px] px-2.5 text-small transition-colors",
                metric === k ? "bg-surface font-medium text-text" : "text-muted hover:text-text",
                focusRing,
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {metric === "videos" ? (
        <ColumnChart
          ariaLabel="Videos created per day over the last 14 days"
          data={points.map((p) => ({
            label: p.label,
            value: p.videos,
            hint: `${p.label}: ${p.videos} video${p.videos === 1 ? "" : "s"}`,
          }))}
          formatTick={(v) => (Number.isInteger(v) ? String(v) : "")}
        />
      ) : (
        <ColumnChart
          ariaLabel="Daily studio spend over the last 14 days"
          data={points.map((p) => ({
            label: p.label,
            value: p.spendUsd,
            hint: `${p.label}: $${p.spendUsd.toFixed(2)}`,
          }))}
          formatTick={(v) => `$${v}`}
          referenceValue={dailyCapUsd ?? undefined}
          referenceLabel={dailyCapUsd !== null ? `Cap $${dailyCapUsd.toFixed(0)}` : undefined}
        />
      )}
    </div>
  );
}
