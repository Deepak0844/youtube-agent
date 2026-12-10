"use client";

import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn";

/** Measure container width so SVG viewBox matches real CSS pixels (prevents tiny unreadable ticks on 390px phones). */
function useChartWidth(fallback = 480): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const w = Math.round(el.clientWidth);
      if (w >= 200) setWidth(w);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/** Compute clean round Y ticks (1, 2, 2.5, 5 × 10^n) starting at 0 up to >= max. */
export function roundTicks(maxVal: number, count = 4): number[] {
  const safeCount = Number.isFinite(count) && count >= 1 ? Math.trunc(count) : 4;
  const top = Number.isFinite(maxVal) && maxVal > 0 ? maxVal : safeCount;
  const raw = top / safeCount;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const hi = Math.ceil(top / step) * step || step;
  const out: number[] = [];
  for (let v = 0; v <= hi + step * 0.001; v += step) out.push(Number(v.toFixed(6)));
  return out;
}

export interface BarDatum {
  label: string;
  value: number;
  hint?: string;
}

export type TickFormat = "number" | "compact" | "percent" | "usd" | "int";

export function formatChartTick(v: number, fmt: TickFormat = "number"): string {
  if (!Number.isFinite(v)) return "";
  switch (fmt) {
    case "compact":
      return Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(Math.abs(v) >= 10_000 ? 0 : 1)}k` : String(v);
    case "percent":
      return `${v}%`;
    case "usd":
      return `$${v}`;
    case "int":
      return Number.isInteger(v) ? String(v) : "";
    default:
      return String(v);
  }
}

/**
 * Minimalist column chart for time-series counts or spend.
 * Follows app-screens §6: 0 baseline, 3–5 horizontal gridlines, no y-axis line, 1 chart hue, flat x labels.
 */
export function ColumnChart({
  data,
  height = 180,
  ariaLabel,
  tickFormat = "number",
  referenceValue,
  referenceLabel,
  className,
}: {
  data: readonly BarDatum[];
  height?: number;
  ariaLabel: string;
  tickFormat?: TickFormat;
  referenceValue?: number;
  referenceLabel?: string;
  className?: string;
}) {
  const [wrapRef, w] = useChartWidth(480);
  const padL = w < 400 ? 38 : 44;
  const padR = 10;
  const padT = referenceLabel ? 20 : 12;
  const padB = 24;
  const plotW = Math.max(120, w - padL - padR);
  const plotH = height - padT - padB;
  const safeVal = (v: number) => (Number.isFinite(v) ? v : 0);
  const maxVal = Math.max(0, safeVal(referenceValue ?? 0), ...data.map((d) => safeVal(d.value)));
  const yTicks = roundTicks(maxVal, 4);
  const yMax = yTicks[yTicks.length - 1] ?? 1;
  const yFor = (v: number) => padT + plotH - (Math.max(0, safeVal(v)) / yMax) * plotH;

  const n = Math.max(1, data.length);
  const slotW = plotW / n;
  const barW = Math.min(28, Math.max(6, slotW * 0.62));
  const maxLabels = w < 400 ? 4 : 6;
  const step = n <= maxLabels ? 1 : Math.ceil(n / maxLabels);

  return (
    <div ref={wrapRef} className={cn("min-w-0 w-full", className)}>
      <svg
        viewBox={`0 0 ${w} ${height}`}
        className="block h-auto w-full select-none tabular-nums"
        role="img"
        aria-label={ariaLabel}
      >
        <title>{ariaLabel}</title>
        {yTicks.map((t, i) => {
          const y = yFor(t);
          return (
            <g key={t}>
              <line
                x1={padL}
                x2={w - padR}
                y1={y}
                y2={y}
                stroke={i === 0 ? "var(--control)" : "var(--border)"}
                strokeWidth={1}
                shapeRendering="crispEdges"
              />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize={11} fill="var(--faint)">
                {formatChartTick(t, tickFormat)}
              </text>
            </g>
          );
        })}
        {referenceValue !== undefined && referenceValue > 0 ? (
          <g>
            <line
              x1={padL}
              x2={w - padR}
              y1={yFor(referenceValue)}
              y2={yFor(referenceValue)}
              stroke="var(--muted)"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            {referenceLabel ? (
              <text x={w - padR} y={yFor(referenceValue) - 5} textAnchor="end" fontSize={11} fill="var(--muted)">
                {referenceLabel}
              </text>
            ) : null}
          </g>
        ) : null}
        {data.map((d, i) => {
          const x = padL + i * slotW + (slotW - barW) / 2;
          const y = yFor(d.value);
          const h = Math.max(0, yFor(0) - y);
          const showLabel = i % step === 0 || (i === n - 1 && n <= maxLabels);
          return (
            <g key={`${d.label}-${i}`}>
              {h > 0 ? (
                <rect x={x} y={y} width={barW} height={h} rx={2} fill="var(--chart-1)">
                  <title>{d.hint ?? `${d.label}: ${formatChartTick(d.value, tickFormat)}`}</title>
                </rect>
              ) : null}
              {showLabel ? (
                <text x={padL + i * slotW + slotW / 2} y={height - 6} textAnchor="middle" fontSize={11} fill="var(--faint)">
                  {d.label}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export interface LinePoint {
  label: string;
  value: number;
  hint?: string;
}

/**
 * Straight-segment 2px line chart with optional 1px dashed target and 1 event annotation.
 */
export function LineChart({
  data,
  height = 180,
  ariaLabel,
  fixedMax,
  tickFormat = "number",
  targetValue,
  targetLabel,
  markerIndex,
  markerLabel,
  className,
}: {
  data: readonly LinePoint[];
  height?: number;
  ariaLabel: string;
  fixedMax?: number;
  tickFormat?: TickFormat;
  targetValue?: number;
  targetLabel?: string;
  markerIndex?: number;
  markerLabel?: string;
  className?: string;
}) {
  const [wrapRef, w] = useChartWidth(480);
  const padL = w < 400 ? 38 : 44;
  const padR = 12;
  const padT = markerLabel ? 22 : 12;
  const padB = 24;
  const plotW = Math.max(120, w - padL - padR);
  const plotH = height - padT - padB;
  const safeVal = (v: number) => (Number.isFinite(v) ? v : 0);
  const maxVal = fixedMax ?? Math.max(0, safeVal(targetValue ?? 0), ...data.map((d) => safeVal(d.value)));
  const yTicks = fixedMax === 100 ? [0, 25, 50, 75, 100] : roundTicks(maxVal, 4);
  const yMax = yTicks[yTicks.length - 1] ?? 100;
  const yFor = (v: number) => padT + plotH - (Math.max(0, Math.min(yMax, safeVal(v))) / yMax) * plotH;
  const n = Math.max(1, data.length);
  const xFor = (i: number) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
  const points = data.map((d, i) => `${xFor(i).toFixed(1)},${yFor(d.value).toFixed(1)}`).join(" ");
  const maxLabels = w < 400 ? 4 : 6;
  const step = n <= maxLabels ? 1 : Math.ceil(n / maxLabels);

  return (
    <div ref={wrapRef} className={cn("min-w-0 w-full", className)}>
      <svg
        viewBox={`0 0 ${w} ${height}`}
        className="block h-auto w-full select-none tabular-nums"
        role="img"
        aria-label={ariaLabel}
      >
        <title>{ariaLabel}</title>
        {yTicks.map((t, i) => {
          const y = yFor(t);
          return (
            <g key={t}>
              <line
                x1={padL}
                x2={w - padR}
                y1={y}
                y2={y}
                stroke={i === 0 ? "var(--control)" : "var(--border)"}
                strokeWidth={1}
                shapeRendering="crispEdges"
              />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize={11} fill="var(--faint)">
                {formatChartTick(t, tickFormat)}
              </text>
            </g>
          );
        })}
        {targetValue !== undefined ? (
          <g>
            <line
              x1={padL}
              x2={w - padR}
              y1={yFor(targetValue)}
              y2={yFor(targetValue)}
              stroke="var(--muted)"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            {targetLabel ? (
              <text x={w - padR} y={yFor(targetValue) - 5} textAnchor="end" fontSize={11} fill="var(--muted)">
                {targetLabel}
              </text>
            ) : null}
          </g>
        ) : null}
        {data.length >= 2 ? (
          <polyline fill="none" stroke="var(--chart-1)" strokeWidth={2} strokeLinejoin="miter" points={points} />
        ) : data.length === 1 ? (
          <circle cx={xFor(0)} cy={yFor(data[0]!.value)} r={3.5} fill="var(--chart-1)" />
        ) : null}
        {markerIndex !== undefined && markerIndex >= 0 && markerIndex < data.length ? (
          <g>
            <line
              x1={xFor(markerIndex)}
              x2={xFor(markerIndex)}
              y1={padT}
              y2={yFor(0)}
              stroke="var(--chart-1)"
              strokeWidth={1}
              strokeDasharray="2 2"
            />
            {markerLabel ? (
              <text
                x={Math.min(w - padR - 4, Math.max(padL + 4, xFor(markerIndex)))}
                y={13}
                textAnchor={markerIndex > n * 0.7 ? "end" : markerIndex < n * 0.25 ? "start" : "middle"}
                fontSize={11}
                fontWeight={500}
                fill="var(--chart-1)"
              >
                {markerLabel}
              </text>
            ) : null}
          </g>
        ) : null}
        {data.map((d, i) =>
          i % step === 0 || (i === n - 1 && n <= maxLabels) ? (
            <text key={`${d.label}-${i}`} x={xFor(i)} y={height - 6} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} fontSize={11} fill="var(--faint)">
              {d.label}
            </text>
          ) : null,
        )}
      </svg>
    </div>
  );
}

/**
 * Bullet bar: actual value against a 1px vertical target tick mark (app-screens §6.1).
 */
export function BulletRow({
  label,
  value,
  target,
  valueText,
  targetText,
  goodAbove = true,
}: {
  label: string;
  value: number | null;
  target: number;
  valueText: string;
  targetText: string;
  goodAbove?: boolean;
}) {
  const max = Math.max(target * 1.3, (value ?? 0) * 1.15, 1);
  const valPct = value === null ? 0 : Math.min(100, Math.max(0, (value / max) * 100));
  const tgtPct = Math.min(100, Math.max(0, (target / max) * 100));
  const onTrack = value !== null && (goodAbove ? value >= target : value <= target);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-body">
        <span className="min-w-0 truncate font-medium text-text">{label}</span>
        <span className="shrink-0 text-small tabular-nums text-muted">
          <span className={onTrack ? "font-medium text-text" : "font-medium text-warning"}>{valueText}</span>
          {" / "}
          {targetText}
        </span>
      </div>
      <div className="relative h-2 w-full overflow-visible rounded-full bg-raised">
        {value !== null && valPct > 0 ? (
          <div
            className={cn("h-full rounded-full", onTrack ? "bg-text" : "bg-accent")}
            style={{ width: `${valPct}%` }}
          />
        ) : null}
        <span
          aria-hidden
          title={`Target: ${targetText}`}
          className="absolute top-[-3px] bottom-[-3px] w-0.5 bg-text"
          style={{ left: `${tgtPct}%` }}
        />
      </div>
    </div>
  );
}

/**
 * Plan usage bar (Charts.plan): spent fill + committed/reserved lighter fill + overrun tone.
 */
export function PlanBar({
  label,
  spent,
  reserved = 0,
  cap,
  summary,
}: {
  label: string;
  spent: number;
  reserved?: number;
  cap: number | null;
  summary: string;
}) {
  const total = spent + reserved;
  const pctSpent = cap && cap > 0 ? Math.min(100, Math.round((spent / cap) * 100)) : 0;
  const pctRes = cap && cap > 0 ? Math.min(100 - pctSpent, Math.round((reserved / cap) * 100)) : 0;
  const over = cap !== null && cap > 0 && total > cap;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-body font-medium text-text">{label}</span>
        <span className="text-small tabular-nums text-muted">{summary}</span>
      </div>
      {cap !== null && cap > 0 ? (
        <div className="flex h-2 w-full overflow-hidden rounded-full bg-raised" role="progressbar" aria-valuenow={pctSpent + pctRes} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
          {pctSpent > 0 ? <div className={cn("h-full", over ? "bg-negative" : "bg-text")} style={{ width: `${pctSpent}%` }} /> : null}
          {pctRes > 0 ? <div className="h-full bg-control" style={{ width: `${pctRes}%` }} /> : null}
        </div>
      ) : null}
    </div>
  );
}
