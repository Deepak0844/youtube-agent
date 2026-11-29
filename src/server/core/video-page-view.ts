import type { GateId } from "@/server/core/gates";
import { FORCE_RERUN_LONG_ONLY, FORCE_RERUN_STAGES, ttsRerunProblem, type RunStatus, type StageName } from "@/server/core/pipeline-plan";
import { microToUsd } from "@/server/core/llm-catalog";
import { isReframeFormat, REFRAME_FORMATS, type ReframeFormat } from "./reframe";

// Pure view-model for the video page (/videos/[id]). No IO: tab parsing, the stage strip's plain words, the time estimate
// rule, and the QA findings shape. Nothing here invents a number: no estimate unless there are enough past runs.

export const TABS = [
  { id: "script", label: "Script" },
  { id: "beats", label: "Beats" },
  { id: "preview", label: "Preview" },
  { id: "evidence", label: "Evidence" },
  { id: "titles", label: "Titles" },
  { id: "clips", label: "Clips" },
  { id: "cost", label: "Cost" },
  { id: "qa", label: "QA" },
  { id: "sound", label: "Sound" },
  { id: "audit", label: "Audit" },
  { id: "log", label: "Log" },
] as const;
/** Only a lemo film has this one, in front of the others. */
export const SESSION_TAB = { id: "session", label: "Session" } as const;
export type TabId = (typeof TABS)[number]["id"] | typeof SESSION_TAB["id"];

/** Anything unknown falls back to Script (never an error). */
export function parseTab(raw: unknown, lemo?: { imported: boolean }): TabId {
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (lemo && v === SESSION_TAB.id) return SESSION_TAB.id;
  return TABS.find((t) => t.id === v)?.id ?? (lemo && !lemo.imported ? SESSION_TAB.id : "script");
}

export const STAGE_LABELS: Record<StageName, string> = {
  outline: "Outline", draft: "Draft", pictures: "Pictures", build: "Build", generate: "Generate", shots: "Shots", tts: "Narration", render: "Render", tsx_author: "Code scene", montage: "Edit footage", voice: "Voice", sfx: "Sound", qa: "Check", repair_scenes: "Scene repair", reframe: "Re-frame", thumbnail: "Thumbnail", derive: "Clip from the long video", seo: "Titles", reply_drafts: "Reply drafts", clips: "Clips", ingest_source: "Prepare uploaded video", lemo_voice: "Lemo narration", lemo_import: "Bring in the film",
};
const VERB: Record<StageName, string> = {
  outline: "Planning the outline", draft: "Drafting", pictures: "Finding pictures", build: "Building", generate: "Generating", shots: "Planning the clips", tts: "Recording narration", render: "Rendering", tsx_author: "Writing and rendering the code scene", montage: "Editing the footage", voice: "Mixing voice", sfx: "Adding sound", qa: "Checking quality", repair_scenes: "Repairing scenes", reframe: "Re-framing", thumbnail: "Drawing the thumbnail", derive: "Cutting the clip", seo: "Writing titles", reply_drafts: "Drafting replies", clips: "Cutting clips", ingest_source: "Preparing the uploaded video", lemo_voice: "Voicing the lines", lemo_import: "Bringing in the film",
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

/** "Re-run this step" is offered for a finished free step (render, voice, sfx, qa; the code scene of a long video, which reuses its saved chapters; tts only while the current voice route is free) of a live video with nothing running and no upload. */
export const forceRerunOffered = (stage: StageName, runStatus: RunStatus | undefined, videoStatus: string, anyActive = false, hasUpload = false, voiceProvider?: string | null, localUrl?: string | null, format?: "short" | "long"): boolean =>
  FORCE_RERUN_STAGES.includes(stage) && (!FORCE_RERUN_LONG_ONLY.includes(stage) || format === "long") && (stage !== "tts" || ttsRerunProblem(voiceProvider, localUrl) === null) && runStatus === "succeeded" && (videoStatus === "active" || videoStatus === "waiting") && !anyActive && !hasUpload;

export interface VoiceId { provider: string; voice: string }
/** The narration voice setting no longer matches the voice that made the narration. Unknown stored voice (old rows) is never "changed". */
export const voiceChanged = (stored: VoiceId | null, current: VoiceId | null): boolean =>
  stored !== null && current !== null && (stored.provider !== current.provider || (current.voice !== "" && stored.voice !== current.voice)); // route without a named voice (edge default): provider only

/** What a re-run costs: only the cost plan knows; the generate step is the one paid step it lists. */
export function rerunCostNote(stage: StageName, planTotalMicroUsd: number | null): string {
  if (stage !== "generate") return "Not part of the cost plan: no paid items.";
  return planTotalMicroUsd && planTotalMicroUsd > 0 ? `Costs up to $${microToUsd(planTotalMicroUsd)} (the cost plan's paid items).` : "No paid items in the cost plan.";
}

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

/** Formats that have a finished re-framed file: any succeeded `reframe` run whose result names it. */
export function reframedFormats(runs: ReadonlyArray<{ name: string; status: string; result: unknown }>): ReframeFormat[] {
  const done = new Set<string>();
  for (const r of runs) {
    const f = r.name === "reframe" && r.status === "succeeded" && typeof r.result === "object" && r.result !== null ? (r.result as { format?: unknown }).format : undefined;
    if (isReframeFormat(f)) done.add(f);
  }
  return REFRAME_FORMATS.filter((f) => done.has(f));
}

/** The step bar under the video title (UI redesign spec §4.3): one cell per step, told apart by word and shape. */
export type StepBarState = "done" | "waiting" | "running" | "failed" | "todo";
const STEP_BAR: Record<UiState, StepBarState> = { done: "done", needs_you: "waiting", running: "running", failed: "failed", pending: "todo" };
export function stepBar(stages: ReadonlyArray<{ label: string; state: UiState }>): Array<{ label: string; state: StepBarState }> {
  return stages.map((s) => ({ label: s.label, state: STEP_BAR[s.state] }));
}

const KIND_NAMES: Record<string, string> = { tsx: "Custom animation", collage: "Picture collage", ai: "AI video", montage: "Montage", lemo: "Lemo film" };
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

/** For a long code-scene video's script: how many chapters will be drawn (the chapter number in the beat ids c1_b1, c2_b1 ...) and what that takes, in plain words. Null when no beat names a chapter. */
export function longDrawNote(beats: ReadonlyArray<{ id: string }>): string | null {
  const chapters = new Set<number>();
  for (const b of beats) {
    const m = /^c(\d{1,2})_/.exec(b.id);
    if (m) chapters.add(Number(m[1]));
  }
  const n = chapters.size;
  if (n === 0) return null;
  const hours = (n * CHAPTER_DRAW_MINUTES) / 60;
  return `Approving this script starts the drawing: ${n} chapters, one Claude run each. Nothing is billed here (it uses your Claude subscription), but plan for about ${hours.toFixed(1)} hours and about \u20B9${(n * CHAPTER_DRAW_INR).toLocaleString("en-IN")} of usage at API prices. A usage limit pauses it and finished chapters are kept. This is an estimate from earlier runs.`;
}
