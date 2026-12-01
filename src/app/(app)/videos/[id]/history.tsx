import { describeDetail } from "@/server/core/audit-view";
import { microToUsd } from "@/server/core/llm-catalog";
import type { StageName } from "@/server/core/pipeline-plan";
import { STAGE_LABELS, STATE_WORDS, type StageView, type UiState } from "@/server/core/video-page-view";
import type { VideoPage } from "@/server/db/video-page";
import { LogTail } from "@/ui/domain/log-tail";
import { Pill } from "@/ui/primitives/pill";
import { Box } from "./box";

const STATE_TONE: Record<UiState, "neutral" | "positive" | "negative" | "warning"> = { pending: "neutral", running: "neutral", done: "positive", failed: "negative", needs_you: "warning" };
const usd = (micro: number) => `$${microToUsd(micro)}`;
const dt = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const asObj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const Empty = ({ children }: { children: React.ReactNode }) => <p data-testid="empty" className="m-0 rounded-card border border-dashed border-border p-pad text-body text-muted">{children}</p>;

/** History: the steps (with an older video's cost plan and notes), the logs, the Claude runs and the audit trail. */
export function History({ p }: { p: VideoPage }) {
  const items = Array.isArray(asObj(p.costPlan).items) ? (asObj(p.costPlan).items as Array<Record<string, unknown>>) : [];
  return (
    <div className="vpage-cols vpage-cols-4">
      <Box title="Steps">
        <ol data-testid="stage-strip" className="m-0 flex list-none flex-col gap-3 p-0">
          {p.stages.map((s: StageView) => (
            <li key={s.stage} id={`stage-${s.stage}`} data-stage={s.stage} data-state={s.state} className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-body font-medium">{s.label}</span>
                <Pill tone={STATE_TONE[s.state]}>{STATE_WORDS[s.state]}</Pill>
              </div>
              <p className="m-0 text-small text-muted [overflow-wrap:anywhere]">{s.detail}{s.timeLeft ? ` · ${s.timeLeft}` : ""}</p>
              {s.stage === "tts" && p.voice.stored ? <p data-testid="narration-voice" className="m-0 text-small text-muted [overflow-wrap:anywhere]">Voice: {p.voice.stored.provider} / {p.voice.stored.voice}</p> : null}
            </li>
          ))}
        </ol>
        {p.film ? null : (
          <div className="flex min-w-0 flex-col gap-1">
            <h3 className="m-0 text-section font-medium">Cost plan</h3>
            {p.costPlanTotalMicroUsd === null ? <p className="m-0 text-body text-muted">No cost plan yet. The build step writes it.</p> : (
              <>
                <p className="m-0 text-body text-muted">Most this video can spend on paid generation: <span className="tabular-nums">{usd(p.costPlanTotalMicroUsd)}</span></p>
                {items.length === 0 ? <p className="m-0 text-body text-muted">No paid items: everything is free.</p> : <ul className="m-0 flex list-none flex-col gap-1 p-0 text-body">{items.map((it, i) => <li key={i} className="flex justify-between gap-4"><span>{String(it.kind)} from {String(it.provider)}</span><span className="tabular-nums text-muted">{usd(Number(it.quoteMicroUsd) || 0)}</span></li>)}</ul>}
              </>
            )}
          </div>
        )}
        {p.kindNote ? <p data-testid="kind-note" className="m-0 text-small text-muted">{p.kindNote}</p> : null}
        {p.engineUsage.length > 0 ? (
          <ul data-testid="engine-usage-lines" className="m-0 flex list-none flex-col gap-1 p-0 text-small text-muted">
            {p.engineUsage.map((u) => <li key={u.stage}><span className="font-medium text-text">{STAGE_LABELS[u.stage as StageName] ?? u.stage}:</span> {u.line}</li>)}
          </ul>
        ) : null}
      </Box>
      <Box title="Logs">
        {p.log.length === 0 ? <Empty>Nothing logged yet. Step logs show up here while the video is being made.</Empty> : (
          <>
            <LogTail lines={p.log} max={100} stacked className="max-h-none overflow-visible border-0 bg-transparent p-0" />
            <p className="m-0 text-small text-faint">Times in IST.</p>
          </>
        )}
      </Box>
      <ClaudeRuns p={p} />
      <Box title="Audit trail">
        {p.audit.length === 0 ? <Empty>Nothing in the audit log for this video yet.</Empty> : (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {p.audit.map((a) => {
              const d = describeDetail(a.detail);
              return (
                <li key={a.id} className="flex min-w-0 flex-col gap-1 text-body">
                  <span><code className="font-mono text-small">{a.event}</code> <span className="text-small text-faint">{dt.format(new Date(a.at))} IST</span></span>
                  {d.pairs.length > 0 ? <span className="text-small text-muted [overflow-wrap:anywhere]">{d.pairs.map((x) => `${x.key}: ${x.value}`).join(" · ")}</span> : null}
                </li>
              );
            })}
          </ul>
        )}
      </Box>
    </div>
  );
}

/** Claude engine usage of this video: one card per run (model, tokens, time, tools, API-equivalent) and a total. Nothing here is billed. */
function ClaudeRuns({ p }: { p: VideoPage }) {
  const t = p.engineTotals;
  if (p.engineRuns.length === 0 || !t) return null;
  return (
    <Box title="Claude engine" testid="engine-usage">
      <p className="m-0 text-small text-muted">
        Runs on your Claude subscription, so nothing here is billed. The dollar figure is what the same tokens would cost at API prices; the real limit is your Claude usage window.
      </p>
      <p data-testid="engine-total" className="m-0 text-body">
        <span className="font-semibold">Total:</span> {t.runs} run{t.runs === 1 ? "" : "s"}, {t.turns} turns, {t.duration}, {t.tokens}; {t.apiEquivalent} at API prices.{" "}
        {t.models.length ? `Model${t.models.length === 1 ? "" : "s"}: ${t.models.join(", ")}.` : "Model not reported."}
      </p>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {p.engineRuns.map((r) => (
          <li key={r.id} data-testid="engine-run" className="flex min-w-0 flex-col gap-1 rounded-card border border-border p-3 text-body">
            <p className="m-0 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-medium">{STAGE_LABELS[r.stage as StageName] ?? r.stage}</span>
              <Pill tone={r.statusWord === "Succeeded" ? "positive" : r.statusWord === "Failed" ? "negative" : "neutral"}>{r.statusWord}</Pill>
              <span className="text-muted">{r.when}</span>
            </p>
            <dl className="m-0 grid min-w-0 grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-muted [&_dd]:m-0 [&_dd]:text-text [&_dd]:[overflow-wrap:anywhere]">
              <dt>Model</dt><dd>{r.model}</dd>
              <dt>Time</dt><dd>{r.duration}, {r.turns}</dd>
              <dt>Tokens</dt><dd>{r.tokens}</dd>
              <dt>API price</dt><dd>{r.apiEquivalent}</dd>
              <dt>Tools used</dt><dd>{r.tools}</dd>
            </dl>
            {r.note ? <p className="m-0 text-muted">{r.note}</p> : null}
          </li>
        ))}
      </ul>
    </Box>
  );
}
