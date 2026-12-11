import { canonicalJson, sha256Hex } from "@/server/core/content-hash";
import type { GateId } from "@/server/core/gates";

// The route a video takes (Doc 2 4.1), and the pure decision "what happens next". No IO: the db layer builds the
// PipelineView from rows and acts on the Actions. Stages run strictly one after another; each stage's input hash
// covers the hash of the stage before it, so rerunning an early stage makes every later one stale automatically.

export type VideoFormat = "short" | "long";
export type VideoKind = "mango";
export type ContentKindName = "outline" | "script" | "beats" | "evidence" | "cost_plan" | "video" | "metadata" | "titles" | "narration" | "captions" | "scenes" | "tsx" | "thumbnail" | "clips" | "chapter_scene" | "look_frames";

export const STAGE_NAMES = ["draft", "look", "render", "qa", "thumbnail", "seo", "reply_drafts", "subject"] as const; // thumbnail (long videos), seo (titles, description, tags), reply_drafts (comment replies) and subject (the picked 3D model): on demand, off the hash chain
export type StageName = (typeof STAGE_NAMES)[number];

export interface PlanStep {
  stage: StageName;
  gateBefore?: GateId;
  gateAfter?: GateId;
  resource: "cpu" | "render" | "net";
}

export interface PlanFlags {
  requireEvidence: boolean;
  /** A 3D film: test pictures are made and approved by the owner before the long render. */
  film3d?: boolean;
}

/** The one route: a Mango film, tall (short) and wide (long) alike. Research and plan, the owner's approval of the plan, the 3D
 *  test pictures when asked for, the film, the check. */
export function stagePlan(_kind: VideoKind, _format: VideoFormat, flags: PlanFlags): PlanStep[] {
  return [
    { stage: "draft", gateAfter: "script", resource: "net" },
    ...(flags.film3d ? [{ stage: "look", gateAfter: "look", resource: "net" } satisfies PlanStep] : []),
    { stage: "render", resource: "render" },
    { stage: "qa", gateAfter: "video", resource: "cpu" },
  ];
}

/** Owner gates after the last stage, in order: the stage's own gateAfter (video), evidence when required, publish. */
export function postStageGates(plan: readonly PlanStep[], flags: PlanFlags): GateId[] {
  const last = plan[plan.length - 1];
  const out: GateId[] = [];
  if (last?.gateAfter) out.push(last.gateAfter);
  if (flags.requireEvidence) out.push("evidence");
  out.push("publish");
  return out;
}

/** Content a stage reads, beyond the previous stage's hash. A new version of any of these makes the stage stale. */
// render keeps the inputs it had when other video kinds existed (beats, narration, scenes): changing them would change every
// Mango film's hash and run it again.
export const STAGE_CONTENT_INPUTS: Readonly<Record<StageName, readonly ContentKindName[]>> = {
  draft: [],
  look: ["script"],
  render: ["beats", "narration", "scenes"],
  qa: [],
  thumbnail: [],
  seo: ["script"],
  reply_drafts: [],
  subject: [],
};

/** The route for one video. */
export function routeFor(view: PipelineView): PlanStep[] {
  return stagePlan(view.kind, view.format, view.flags);
}

/** The step before plan[idx] (its hash chains into it), or undefined for the first. */
export function chainPrev(plan: readonly PlanStep[], idx: number): PlanStep | undefined {
  return idx > 0 ? plan[idx - 1] : undefined;
}

export function stageInputHash(stage: StageName, upstream: Record<string, string>, settingsSnapshot: Record<string, unknown>): string {
  return sha256Hex(canonicalJson({ stage, upstream, settings: settingsSnapshot }));
}

export type RunStatus = "queued" | "running" | "succeeded" | "failed" | "needs_decision" | "cancelled";
export const ACTIVE_STATUSES: readonly RunStatus[] = ["queued", "running", "needs_decision"];

export interface PipelineView {
  kind: VideoKind;
  format: VideoFormat;
  flags: PlanFlags;
  /** Mango videos: true when the app's New video form made it (a films row). Without that it is never worked on. */
  film?: boolean;
  /** hash of the video's own parameters (topic, language, notes, kind, format) */
  paramsHash: string;
  /** latest owner send-back note for the script, or null */
  feedback: string | null;
  /** 3D films only: the send-backs of the test pictures. */
  lookFeedback?: string | null;
  videoFeedback?: string | null;
  /** sha256 of the latest version of each content kind that exists */
  content: Partial<Record<ContentKindName, string>>;
  /** newest run per stage */
  runs: Partial<Record<StageName, { status: RunStatus; inputHash: string }>>;
  /** gates whose newest approval is valid for the live content right now */
  approved: ReadonlySet<GateId>;
  /** owner "run again" nonces per stage; absent or empty means never forced, and then no hash changes */
  nonces?: Partial<Record<StageName, string>>;
}

/** Steps the owner may force to run again: only the free local check. A Mango film's render is its AI run, never forced. */
export const FORCE_RERUN_STAGES: readonly StageName[] = ["qa"];

export type Action =
  | { kind: "enqueue"; stage: StageName; inputHash: string }
  | { kind: "wait_stage"; stage: StageName; status: RunStatus }
  | { kind: "wait_gate"; gate: GateId }
  | { kind: "done" };

/** The hash a stage must have to be up to date, given the previous stage's run hash. */
export function expectedInputHash(view: PipelineView, stage: StageName, prevHash: string | null): string {
  const upstream: Record<string, string> = {};
  if (stage === "draft") {
    upstream.params = view.paramsHash;
    upstream.feedback = view.feedback ?? "";
    // Kept from when long videos had an outline step: a wide film's draft hash still holds these two (outline is "none").
    if (view.format === "long") {
      upstream.prev = prevHash ?? "";
      upstream.outline = view.content.outline ?? "none";
    }
  } else {
    upstream.prev = prevHash ?? "";
  }
  if (stage === "look") upstream.feedback = view.lookFeedback ?? "";
  if (stage === "render" && view.flags.film3d) upstream.look = view.content.look_frames ?? "none"; // new pictures, new film
  if (stage === "render" && view.videoFeedback) upstream.change = view.videoFeedback; // only when set: older hashes stay
  for (const k of STAGE_CONTENT_INPUTS[stage]) upstream[k] = view.content[k] ?? "none";
  if (stage === "qa") upstream.film = view.content.script ?? "none"; // the script carries the film's own hash, so a new film is checked again
  const nonce = view.nonces?.[stage];
  if (nonce) upstream.nonce = nonce; // only when set: every hash made before forced reruns existed stays identical
  return stageInputHash(stage, upstream, {});
}

/** Exactly one next action for a video (the route is sequential). Never reruns a stage that has an active run and never
 *  touches anything after the last stage except to say which owner gate is open. */
export function nextActions(view: PipelineView): Action[] {
  // SAFETY: a Mango video without a films row (made earlier by the terminal command) gets no job and no gate: work on it spends money.
  if (!view.film) return [];
  const plan = routeFor(view);
  let prevHash: string | null = null;
  let prev: PlanStep | undefined;
  for (const step of plan) {
    const gates = [prev?.gateAfter, step.gateBefore].filter((g): g is GateId => g !== undefined);
    for (const g of gates) if (!view.approved.has(g)) return [{ kind: "wait_gate", gate: g }];
    const want = expectedInputHash(view, step.stage, prevHash);
    const run = view.runs[step.stage];
    if (run && ACTIVE_STATUSES.includes(run.status)) return [{ kind: "wait_stage", stage: step.stage, status: run.status }];
    if (!run || run.inputHash !== want) return [{ kind: "enqueue", stage: step.stage, inputHash: want }];
    if (run.status !== "succeeded") return [{ kind: "wait_stage", stage: step.stage, status: run.status }]; // failed or cancelled: a human reruns it
    prevHash = run.inputHash;
    prev = step;
  }
  for (const g of postStageGates(plan, view.flags)) if (!view.approved.has(g)) return [{ kind: "wait_gate", gate: g }];
  return [{ kind: "done" }];
}
