import type { BeatRow } from "@/server/core/beat-rows";

// Read-only: individual beat cards matching Stitch Script view, stacked cleanly on all viewports.
export function BeatTable({ rows, shownForReal, style }: { rows: BeatRow[]; shownForReal?: string | null; style?: string | null }) {
  if (rows.length === 0) return null;
  return (
    <div data-testid="beat-table" className="flex min-w-0 flex-col gap-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="m-0 text-small font-semibold text-text">Scenes ({rows.length})</h4>
        <span className="text-small text-muted [overflow-wrap:anywhere]">Style: <span data-testid="beat-style">{style || "default"}</span></span>
      </div>
      {shownForReal ? <p data-testid="shown-for-real" className="m-0 max-w-[68ch] text-body [overflow-wrap:anywhere]"><span className="text-muted">Shown for real: </span>{shownForReal}</p> : null}
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {rows.map((r, i) => (
          <li key={i} className="flex min-w-0 flex-col gap-1.5 rounded-control border border-border bg-page p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-small font-semibold text-text">
                Beat {i + 1} · <code className="font-mono text-small font-medium text-muted">{r.name}</code>
              </span>
            </div>
            <p className="m-0 text-body text-text [overflow-wrap:anywhere]">{r.line}</p>
            <p className="m-0 text-small text-muted [overflow-wrap:anywhere]">
              On screen: {r.action || "No picture note"}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}
