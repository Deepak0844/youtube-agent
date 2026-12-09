import { homedir } from "node:os";
import { Suspense } from "react";
import { findOpenCode, listOpenCodeModels } from "@/server/engine/opencode";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { requireOwner } from "@/lib/auth/require-owner";
import { localServiceBlockers, MAX_LOCAL_SERVICES, ownServiceConfigProblem } from "@/server/core/local-services";
import { getPool } from "@/server/db/pool";
import { FX_SOURCES, fxNote } from "@/server/core/fx-rate";
import { loadEngineModel, loadEngineSwitch, loadFilmEngine, loadFilmStopInr, loadInrAuto, loadInrRate, loadSystemSettings } from "@/server/db/system-settings";
import { getSystemStatus, type SystemStatus } from "@/server/db/system-status";
import { engineUsageSummary } from "@/server/db/engine-runs";
import { Pill } from "@/ui/primitives/pill";
import { Progress } from "@/ui/primitives/progress";
import { EngineNumbersSection } from "./engine-numbers-section";
import { RateForm } from "./rate-form";
import { RunNowForms } from "./run-now";
import { BackupSection } from "./backup-section";
import { FilmEngineForm } from "./film-engine-form";
import { CutoverForm, EngineSwitchForm, KillSwitchForm, LimitsForm, LocalServicesForm } from "./forms";

export const metadata = { title: "System" };

// Reads the session (cookies) and live server facts, so everything sits inside <Suspense> with a static frame.
export default function SystemSettings() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned />
    </Suspense>
  );
}

/** The rupee card's switch and its one-line note ("From Frankfurter ..., rate of 2026-11-13, fetched 2026-11-14 10:30 IST"). */
async function rateCard(db: ReturnType<typeof getPool>) {
  const { auto, meta } = await loadInrAuto(db);
  return { auto, note: meta ? fxNote(meta) : null, credits: FX_SOURCES.map((s) => s.credit).join("; ") };
}

/** The saved choice, and what OpenCode itself offers right now. A missing or silent OpenCode never breaks the page. */
async function openCodeCard(db: ReturnType<typeof getPool>) {
  const choice = await loadFilmEngine(db);
  const program = await findOpenCode({ override: choice.path, platform: process.platform, home: homedir(), pathEnv: process.env.PATH ?? "" });
  const models = program ? await listOpenCodeModels(program).catch(() => []) : [];
  return { ...choice, program: program && { version: program.version, bin: program.bin }, models };
}

async function Owned() {
  await requireOwner();
  const db = getPool();
  const [status, view, engine, engineOn, engineModel, filmLimitInr] = await Promise.all([getSystemStatus(db), loadSystemSettings(db), engineUsageSummary(db).catch(() => null), loadEngineSwitch(db), loadEngineModel(db), loadFilmStopInr(db)]);
  const { renders, jobs, warnGb, longMinutes, services } = view;
  const blockers = localServiceBlockers();
  const configProblem = ownServiceConfigProblem();
  return (
    // Wide screens: two columns of cards; Status and the two long forms span both (UI redesign: no half-empty pages).
    <div className="grid min-w-0 gap-layout xl:grid-cols-2 xl:items-start">
      <h1 className="text-page-title font-semibold tracking-tight xl:col-span-2">System</h1>
      <div className="min-w-0 xl:col-span-2"><Status s={status} engine={engine} /></div>
      <BackupSection />
      <RateForm rate={await loadInrRate(db)} {...await rateCard(db)} />
      <section aria-labelledby="limits-h" className="rounded-card border border-border bg-surface p-pad xl:col-span-2">
        <h2 id="limits-h" className="text-title font-semibold">Limits</h2>
        <p className="mt-1 mb-5 text-body text-muted">How much the studio does at once, and how long a video may run.</p>
        <LimitsForm
          renders={renders}
          jobs={jobs}
          warnGb={warnGb}
          longMinutes={longMinutes}
          renderTimeoutS={view.renderTimeoutS}
        />
      </section>
      <div className="min-w-0 xl:col-span-2"><EngineNumbersSection /></div>
      <section aria-labelledby="engine-h" className="rounded-card border border-border bg-surface p-pad">
        <h2 id="engine-h" className="text-title font-semibold">Film engine</h2>
        <p className="mt-1 mb-5 max-w-[60ch] text-body text-muted">
          On: Claude Code on your subscription researches a film, and after you approve its plan, draws it and writes its sound.
          Off: no new film can start and no film step runs. Nothing is billed by Claude; the limit is counted at list price.
        </p>
        <EngineSwitchForm on={engineOn} model={engineModel} filmLimitInr={filmLimitInr} />
      </section>
      <section aria-labelledby="engines-h" className="rounded-card border border-border bg-surface p-pad">
        <h2 id="engines-h" className="text-title font-semibold">Engine for each step</h2>
        <p className="mt-1 mb-5 max-w-[60ch] text-body text-muted">Claude Code, or OpenCode with a model you pick. Both run in the same locked film folder.</p>
        <FilmEngineForm {...await openCodeCard(db)} />
      </section>
      <section aria-labelledby="uploads-h" className="rounded-card border border-border bg-surface p-pad">
        <h2 id="uploads-h" className="text-title font-semibold">Uploads & cutover</h2>
        <p className="mt-1 mb-4 text-body text-muted">
          Kill switch blocks all uploads; Production channels stay gated until go-live cutover. Audited.
        </p>
        <div className="flex flex-col gap-6">
          <KillSwitchForm on={view.killSwitch} />
          <CutoverForm done={view.cutoverDone} />
        </div>
      </section>
      <section aria-labelledby="local-h" className="rounded-card border border-border bg-surface p-pad">
        <h2 id="local-h" className="text-title font-semibold">Local services</h2>
        <p className="mt-1 mb-4 text-body text-muted">
          Allowed LAN/localhost endpoints (e.g. Ollama, LM Studio). Audited.
        </p>
        {configProblem ? (
          <p role="note" className="mb-5 max-w-[60ch] rounded-card bg-pill-negative-bg p-4 text-body text-pill-negative-ink">
            {configProblem}
          </p>
        ) : null}
        {blockers.length > 0 ? (
          <p role="note" className="mb-5 max-w-[60ch] rounded-card bg-pill-warning-bg p-4 text-body text-pill-warning-ink">
            Local services are switched off. The server is missing these settings, so the studio cannot tell which ports are its
            own: {blockers.join(", ")}. Set them, restart, and the list below takes effect.
          </p>
        ) : null}
        <LocalServicesForm entries={services} max={MAX_LOCAL_SERVICES} />
      </section>
    </div>
  );
}

const GB = 1024 ** 3;
const gb = (n: number) => `${(n / GB).toFixed(1)} GB`;

const VAULT: Record<SystemStatus["vault"]["status"], { tone: "positive" | "warning" | "negative"; label: string }> = {
  ok: { tone: "positive", label: "Unlocked" },
  missing_key: { tone: "warning", label: "No master key loaded" },
  wrong_key: { tone: "negative", label: "Wrong master key" },
  unreadable: { tone: "negative", label: "Some keys unreadable" },
};

/** One status tile: label above its value (no label-left / value-far-right rows across a wide card). */
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-control border border-border bg-page p-3">
      <dt className="text-small text-muted">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-2 text-body [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Up({ ok, ms }: { ok: boolean; ms: number | null }) {
  return (
    <>
      {ok && ms !== null ? <span className="text-small text-faint tabular-nums">{ms} ms</span> : null}
      <Pill tone={ok ? "positive" : "negative"}>{ok ? "Reachable" : "Down"}</Pill>
    </>
  );
}

function Status({ s, engine }: { s: SystemStatus; engine: Awaited<ReturnType<typeof engineUsageSummary>> | null }) {
  const v = VAULT[s.vault.status];
  const used = s.disk.totalBytes > 0 ? 1 - s.disk.freeBytes / s.disk.totalBytes : 0;
  return (
    <section aria-labelledby="status-h" className="overflow-hidden rounded-card border border-border bg-surface">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-rule px-pad py-3">
        <h2 id="status-h" className="text-title font-semibold">Status</h2>
        <p className="m-0 text-small text-muted">Read only · no keys or addresses shown</p>
      </div>
      <dl className="m-0 grid grid-cols-2 border-b border-rule sm:grid-cols-4">
        <div className="flex min-w-0 flex-col gap-1 border-r border-b border-rule p-3 sm:border-b-0">
          <dt className="text-small text-muted">Database</dt>
          <dd className="m-0 flex flex-wrap items-center gap-2 text-body font-medium"><Up ok={s.db.ok} ms={s.db.ms} /></dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1 border-b border-rule p-3 sm:border-r sm:border-b-0">
          <dt className="text-small text-muted">Redis</dt>
          <dd className="m-0 flex flex-wrap items-center gap-2 text-body font-medium"><Up ok={s.redis.ok} ms={s.redis.ms} /></dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1 border-r border-rule p-3">
          <dt className="text-small text-muted">Key vault</dt>
          <dd className="m-0 flex flex-wrap items-center gap-2 text-body font-medium"><Pill tone={v.tone}>{v.label}</Pill></dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1 p-3">
          <dt className="text-small text-muted">Job queue</dt>
          <dd className="m-0 flex flex-wrap items-center gap-2 text-small font-medium tabular-nums">
            {s.queue ? (
              <span>{s.queue.waiting} waiting · {s.queue.active} active · {s.queue.failed} failed</span>
            ) : (
              <Pill tone="negative">Unknown (Redis down)</Pill>
            )}
          </dd>
        </div>
      </dl>
      <div className="p-pad">
        <dl className="grid grid-cols-[repeat(auto-fill,minmax(min(230px,100%),1fr))] gap-2">
          <Row label="Disk free">
            <div className="flex w-full flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="tabular-nums">{gb(s.disk.freeBytes)}</span>
                <span className="text-small text-faint tabular-nums">of {gb(s.disk.totalBytes)}</span>
                <Pill tone={used > 0.9 ? "warning" : "neutral"}>{Math.round(used * 100)}% used</Pill>
              </div>
              <Progress value={Math.round(used * 100)} aria-label="Disk usage" />
            </div>
          </Row>
          <Row label="CPU load"><span className="tabular-nums">{Math.round(s.cpuLoad * 100)}%</span></Row>
          <Row label="Memory">
            <span className="tabular-nums">{gb(s.memory.usedBytes)}</span>
            <span className="text-small text-faint tabular-nums">of {gb(s.memory.totalBytes)}</span>
          </Row>
          {s.tools.map((t) => (
            <Row key={t.id} label={t.label}>
              <Pill tone={t.ok ? "positive" : "negative"}>{t.ok ? "Ready" : "Needs attention"}</Pill>
              <span data-testid={`tool-${t.id}`} className="text-small text-muted">{t.detail}{t.fix ? ` ${t.fix}` : ""}</span>
            </Row>
          ))}
          {engine ? (
            <Row label="Claude engine, last 5 h">
              <span data-testid="engine-usage" className="tabular-nums">{engine.tokens.toLocaleString("en-IN")} tokens · {engine.runs} run{engine.runs === 1 ? "" : "s"}</span>
              <span className="text-small text-faint">
                {engine.videosLeft === null ? "videos left: not enough data yet" : `about ${engine.videosLeft} more video${engine.videosLeft === 1 ? "" : "s"} this window (estimate)`}
              </span>
            </Row>
          ) : null}
          <Row label="Storage used">
            <span className="tabular-nums">{s.storageBytes === null ? "Unknown" : gb(s.storageBytes)}</span>
            <span className="text-small text-faint">estimate, refreshed each minute</span>
          </Row>
          <Row label="Storage folder"><code className="font-mono text-small text-muted">{s.disk.root}</code></Row>
          <Row label="Versions">
            <span className="font-mono text-small text-muted tabular-nums">
              app {s.versions.app} · node {s.versions.node} · next {s.versions.next} · postgres {s.versions.postgres ?? "?"}
            </span>
          </Row>
        </dl>
        <h3 className="mt-5 mb-2 text-body font-semibold">Run now</h3>
        <RunNowForms />
      </div>
    </section>
  );
}
