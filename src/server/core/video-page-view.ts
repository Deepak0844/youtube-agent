import type { GateId } from "@/server/core/gates";
import { FORCE_RERUN_STAGES, type RunStatus, type StageName } from "@/server/core/pipeline-plan";

// Pure view-model for the video page (/videos/[id]). No IO: tab parsing, the stage strip's plain words, the time estimate
// rule, and the QA findings shape. Nothing here invents a number: no estimate unless there are enough past runs.

export type GroupId = "main" | "publish" | "checks" | "history";
/** Old one-tab-per-thing addresses open the group that now holds that content. */
const GROUP_OF: Record<string, GroupId> = {
  main: "main", script: "main", beats: "main",
  publish: "publish", titles: "publish", instagram: "publish",
  checks: "checks", evidence: "checks", qa: "checks", sound: "checks",
  history: "history", cost: "history", audit: "history", log: "history",
};
const groupOf = (raw: unknown): GroupId => {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return typeof v === "string" && Object.hasOwn(GROUP_OF, v) ? GROUP_OF[v]! : "main";
};
const MAIN_LABEL = { plan: "Plan", making: "Script and pictures", made: "Video and script" } as const;

/** The tabs a video shows. Publish and Checks appear once a video exists, or earlier when they have content or an old link asks for them. */
export function groupsFor(p: { state: keyof typeof MAIN_LABEL; asked?: unknown; publish?: boolean; checks?: boolean }): { id: GroupId; label: string }[] {
  const asked = groupOf(p.asked);
  const made = p.state === "made";
  return [
    { id: "main" as const, label: MAIN_LABEL[p.state] },
    ...(made || p.publish || asked === "publish" ? [{ id: "publish" as const, label: "Publish" }] : []),
    ...(made || p.checks || asked === "checks" ? [{ id: "checks" as const, label: "Checks" }] : []),
    { id: "history" as const, label: "History" },
  ];
}

/** Anything unknown, or a group this video does not show, falls back to the first tab (never an error). */
export function parseGroup(raw: unknown, groups: readonly { id: GroupId }[]): GroupId {
  const g = groupOf(raw);
  return groups.some((x) => x.id === g) ? g : "main";
}

const LOG_CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" });
/** A log line's time of day, in India time. */
export const logTime = (at: Date): string => LOG_CLOCK.format(at);

export const STAGE_LABELS: Record<StageName, string> = {
  draft: "Draft", look: "Test pictures", render: "Render", qa: "Check", thumbnail: "Thumbnail", seo: "Titles", reply_drafts: "Reply drafts",
};
const VERB: Record<StageName, string> = {
  draft: "Drafting", look: "Making test pictures", render: "Rendering", qa: "Checking quality", thumbnail: "Drawing the thumbnail", seo: "Writing titles", reply_drafts: "Drafting replies",
};

/** Samples needed before a time estimate is shown. */
export const MIN_SAMPLES = 3;
export function median(samples: readonly number[]): number | null {
  if (samples.length < MIN_SAMPLES) return null;
  const s = [...samples].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return min % 60 === 0 ? `${h} h` : `${h} h ${min % 60} min`;
}
export const estimateLabel = (ms: number | null): string => (ms === null ? "no estimate yet" : `about ${fmtDuration(ms)}`);

export type UiState = "pending" | "running" | "done" | "failed" | "needs_you";
export interface RunFact {
  status: RunStatus;
  createdAt: number;
  updatedAt: number;
  /** 0 for a first try, n for the n-th automatic retry. */
  retryNumber: number;
  error: string | null;
  percent: number | null;
}
export interface StageView {
  stage: StageName;
  label: string;
  state: UiState;
  detail: string;
  percent: number | null;
  timeLeft: string | null;
}

export const STATE_WORDS: Record<UiState, string> = { pending: "Not started", running: "Running", done: "Done", failed: "Failed", needs_you: "Needs you" };

export interface StageGate {
  gate: GateId;
  when: "before" | "after";
}

export function stageViews(i: {
  plan: readonly StageName[];
  gates: Partial<Record<StageName, StageGate>>;
  openGate: GateId | null;
  runs: Partial<Record<StageName, RunFact>>;
  estimates: Partial<Record<StageName, number | null>>;
  maxTries: number;
  now: number;
}): StageView[] {
  return i.plan.map((stage): StageView => {
    const r = i.runs[stage];
    const g = i.gates[stage];
    const label = STAGE_LABELS[stage];
    const percent = r?.percent !== null && r?.percent !== undefined ? Math.max(0, Math.min(100, Math.round(r.percent))) : null;
    const v = (state: UiState, detail: string, timeLeft: string | null = null): StageView => ({ stage, label, state, detail, percent, timeLeft });
    const gateOpen = g && i.openGate === g.gate ? `Waiting for your OK on the ${g.gate}` : null;
    if (!r) return gateOpen && g!.when === "before" ? v("needs_you", gateOpen) : v("pending", "Not started");
    if (r.status === "needs_decision") return v("needs_you", "Waiting for your decision");
    if (r.status === "failed") return v("failed", r.error ?? "Failed");
    if (r.status === "cancelled") return v("failed", "Cancelled");
    if (r.status === "queued") return v("running", r.retryNumber > 0 ? `Waiting on the provider, retry ${r.retryNumber} of ${i.maxTries}` : "Waiting to start");
    if (r.status === "running") {
      const est = i.estimates[stage] ?? null;
      const left = est === null ? null : Math.max(0, est - (i.now - r.createdAt));
      return v("running", `${VERB[stage]}${percent !== null ? ` ${percent}%` : ""}`, left === null ? null : `${estimateLabel(left)} left`);
    }
    return gateOpen && g!.when === "after" ? v("needs_you", gateOpen) : v("done", "Done");
  });
}

/** One plain sentence for the top of the page. */
export function headline(views: readonly StageView[], status: string): string {
  const failed = views.find((s) => s.state === "failed");
  if (failed) return `Stopped at ${failed.label}`;
  const you = views.find((s) => s.state === "needs_you");
  if (you) return `Waiting for you: ${you.label}`;
  const running = views.find((s) => s.state === "running");
  if (running) return `${running.detail}`;
  if (status === "done") return "Finished";
  if (status === "cancelled") return "Cancelled";
  return views.length > 0 && views.every((s) => s.state === "done") ? "All steps done" : "Not started";
}

/** Re-run is only possible for a failed or cancelled step of a video that is still live. */
export const rerunOffered = (runStatus: RunStatus | undefined, videoStatus: string): boolean =>
  (runStatus === "failed" || runStatus === "cancelled") && (videoStatus === "active" || videoStatus === "waiting");

/** "Re-run this step" is offered for a finished free step (the check) of a live video with nothing running and no upload. */
export const forceRerunOffered = (stage: StageName, runStatus: RunStatus | undefined, videoStatus: string, anyActive = false, hasUpload = false): boolean =>
  FORCE_RERUN_STAGES.includes(stage) && runStatus === "succeeded" && (videoStatus === "active" || videoStatus === "waiting") && !anyActive && !hasUpload;

export type Severity = "info" | "warn" | "block";
export interface QaFinding {
  id: string;
  severity: Severity;
  text: string;
}
export const SEVERITY_WORDS: Record<Severity, { label: string; tone: "neutral" | "warning" | "negative" }> = {
  info: { label: "Note", tone: "neutral" },
  warn: { label: "Check this", tone: "warning" },
  block: { label: "Must fix", tone: "negative" },
};
export function parseFindings(raw: unknown): QaFinding[] {
  if (!Array.isArray(raw)) return [];
  const out: QaFinding[] = [];
  for (const f of raw) {
    if (f && typeof f === "object") {
      const o = f as Record<string, unknown>;
      if (typeof o.id === "string" && typeof o.text === "string" && (o.severity === "info" || o.severity === "warn" || o.severity === "block")) out.push({ id: o.id, severity: o.severity, text: o.text });
    }
  }
  return out;
}

/** The step bar under the video title (UI redesign spec §4.3): one cell per step, told apart by word and shape. */
export type StepBarState = "done" | "waiting" | "running" | "failed" | "todo";
const STEP_BAR: Record<UiState, StepBarState> = { done: "done", needs_you: "waiting", running: "running", failed: "failed", pending: "todo" };
export function stepBar(stages: ReadonlyArray<{ label: string; state: UiState }>): Array<{ label: string; state: StepBarState }> {
  return stages.map((s) => ({ label: s.label, state: STEP_BAR[s.state] }));
}

/** The last cell of the step bar. */
export function publishStep(upload: "publish_approved" | "uploading" | "uploaded" | "upload_failed" | null, openGate: GateId | null): StepBarState {
  if (upload === "uploaded") return "done";
  if (upload === "upload_failed") return "failed";
  if (upload) return "running";
  return openGate === "evidence" || openGate === "publish" ? "waiting" : "todo";
}

const KIND_NAMES: Record<string, string> = { tsx: "Custom animation", collage: "Picture collage", mango: "Mango film" };
/** The engine's video-type suggestion stored on a finished draft step, as plain text for the Script tab. A suggestion only: it never changes the video's type. Anything unusable is null. */
export function scriptSuggestion(result: unknown): { kind: string; name: string; reason: string } | null {
  const r = typeof result === "object" && result !== null ? (result as Record<string, unknown>) : {};
  if (typeof r.suggestedKind !== "string" || !Object.hasOwn(KIND_NAMES, r.suggestedKind) || typeof r.suggestedReason !== "string") return null;
  const reason = r.suggestedReason.replace(/\s+/g, " ").trim().slice(0, 160);
  return reason ? { kind: r.suggestedKind, name: KIND_NAMES[r.suggestedKind]!, reason } : null;
}

/** What one drawn chapter has cost so far on the owner's Claude usage (real runs: about 19 minutes, about Rs 370 of API-price tokens). An estimate, said so. */
export const CHAPTER_DRAW_MINUTES = 19;
export const CHAPTER_DRAW_INR = 370;

