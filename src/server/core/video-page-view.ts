import type { GateId } from "@/server/core/gates";
import { FORCE_RERUN_STAGES, type RunStatus, type StageName } from "@/server/core/pipeline-plan";

// Pure view-model for the video page (/videos/[id]). No IO: tab parsing, the stage strip's plain words, the time estimate
// rule, and the QA findings shape. Nothing here invents a number: no estimate unless there are enough past runs.

export type StepId = "script" | "pictures" | "video" | "publish" | "history";
/** Old one-tab-per-thing addresses open the step that now holds that content. `main` has no fixed step: it opens the current one. */
const STEP_OF: Record<string, StepId | null> = {
  main: null, script: "script", beats: "script",
  pictures: "pictures", look: "pictures",
  video: "video", checks: "video", evidence: "video", qa: "video", sound: "video",
  publish: "publish", titles: "publish", instagram: "publish",
  history: "history", cost: "history", audit: "history", log: "history",
};
const stepOf = (raw: unknown): StepId | null => {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return typeof v === "string" && Object.hasOwn(STEP_OF, v) ? STEP_OF[v]! : null;
};

export type StepBarState = "done" | "waiting" | "running" | "failed" | "todo";
export type StepView = { id: Exclude<StepId, "history">; label: string; state: StepBarState; sub: string };
const SUB: Record<StepBarState, string> = { done: "Done", waiting: "Waiting for you", running: "Running", failed: "Failed", todo: "Not started" };
const RANK: StepBarState[] = ["failed", "waiting", "running", "todo", "done"];
/** The worst state of a group of steps: a failure shows over a wait, a wait over running, anything unfinished over done. */
const worst = (xs: StepBarState[]): StepBarState => (xs.length === 0 ? "todo" : RANK.find((r) => xs.includes(r))!);

/** The four steps of a video: Script, Pictures, Video (with its checks), Publish. Words and marks come from the state; nothing is invented. */
export function stepsFor(p: {
  stages: ReadonlyArray<{ stage: string; state: UiState }>;
  hasVideo: boolean;
  scriptApproved: boolean;
  filmRunning: boolean;
  upload: "publish_approved" | "uploading" | "uploaded" | "upload_failed" | null;
  uploadPct: number | null;
  openGate: GateId | null;
}): StepView[] {
  const st = (names: string[]) => p.stages.filter((s) => names.includes(s.stage)).map((s) => STEP_BAR[s.state]);
  const script = p.scriptApproved ? "done" : worst(st(["draft"]));
  const pictures = p.hasVideo ? "done" : worst(st(["look"]));
  const video = p.filmRunning ? "running" : p.hasVideo && !st(["render", "qa"]).some((x) => x === "failed" || x === "waiting") ? "done" : worst(st(["render", "qa"]));
  const publish = publishStep(p.upload, p.openGate);
  const mk = (id: StepView["id"], label: string, state: StepBarState, sub = SUB[state]): StepView => ({ id, label, state, sub });
  return [
    mk("script", "Script", script),
    mk("pictures", "Pictures", pictures),
    mk("video", "Video", video),
    mk("publish", "Publish", publish, p.upload === "uploading" && p.uploadPct !== null ? `Uploading ${p.uploadPct}%` : p.upload === "uploaded" ? "Published" : SUB[publish]),
  ];
}

/** The step to open when the address names none: the first one not done (a wait or failure first), else Publish. */
export function currentStep(steps: readonly StepView[]): StepView["id"] {
  const needs = steps.find((s) => s.state === "waiting" || s.state === "failed" || s.state === "running") ?? steps.find((s) => s.state !== "done");
  return needs?.id ?? "publish";
}

/** Any known step in the address, old names included, else the current step. Never an error. */
export function parseStep(raw: unknown, current: StepId): StepId {
  return stepOf(raw) ?? current;
}

const LOG_CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" });
/** A log line's time of day, in India time. */
export const logTime = (at: Date): string => LOG_CLOCK.format(at);

export const STAGE_LABELS: Record<StageName, string> = {
  draft: "Draft", look: "Test pictures", render: "Render", qa: "Check", thumbnail: "Thumbnail", seo: "Titles", reply_drafts: "Reply drafts", subject: "Subject model",
};
const VERB: Record<StageName, string> = {
  draft: "Drafting", look: "Making test pictures", render: "Rendering", qa: "Checking quality", thumbnail: "Drawing the thumbnail", seo: "Writing titles", reply_drafts: "Drafting replies", subject: "Preparing the model",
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
const STEP_BAR: Record<UiState, StepBarState> = { done: "done", needs_you: "waiting", running: "running", failed: "failed", pending: "todo" };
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

