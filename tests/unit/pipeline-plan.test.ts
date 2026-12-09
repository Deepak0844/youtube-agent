import { describe, expect, it } from "vitest";
import type { GateId } from "@/server/core/gates";
import {
  expectedInputHash,
  FORCE_RERUN_STAGES,
  nextActions,
  stageInputHash,
  stagePlan,
  type PipelineView,
  type RunStatus,
} from "@/server/core/pipeline-plan";

const flags = { requireEvidence: true };
const base = (over: Partial<PipelineView> = {}): PipelineView => ({
  kind: "mango",
  format: "short",
  flags,
  paramsHash: "p",
  feedback: null,
  content: {},
  runs: {},
  approved: new Set<GateId>(),
  ...over,
});

/** Walks the route like the db layer would: applies each enqueue as a succeeded run, approving every gate asked for. */
function walk(view: PipelineView, opts: { approve?: boolean } = { approve: true }) {
  const trail: string[] = [];
  const v = { ...view, runs: { ...view.runs }, content: { ...view.content }, approved: new Set(view.approved) };
  for (let i = 0; i < 40; i++) {
    const [a] = nextActions(v);
    if (!a) throw new Error("no action");
    if (a.kind === "enqueue") {
      trail.push(a.stage);
      v.runs[a.stage] = { status: "succeeded", inputHash: a.inputHash };
      if (a.stage === "draft") {
        v.content.script = "s1";
        v.content.beats = "b1";
      }
      continue;
    }
    if (a.kind === "wait_gate") {
      trail.push(`gate:${a.gate}`);
      if (!opts.approve) return { trail, v };
      v.approved.add(a.gate);
      continue;
    }
    trail.push(a.kind);
    return { trail, v };
  }
  throw new Error("did not settle");
}

describe("stageInputHash", () => {
  it("is_stable_and_sensitive_to_every_part", () => {
    const h = stageInputHash("draft", { a: "1" }, { s: 1 });
    expect(h).toBe(stageInputHash("draft", { a: "1" }, { s: 1 }));
    expect(h).not.toBe(stageInputHash("render", { a: "1" }, { s: 1 }));
    expect(h).not.toBe(stageInputHash("draft", { a: "2" }, { s: 1 }));
    expect(h).not.toBe(stageInputHash("draft", { a: "1" }, { s: 2 }));
  });
});

describe("stage nonce (owner forced rerun)", () => {
  const film = (over: Partial<PipelineView> = {}) => base({ film: true, flags: { requireEvidence: false }, ...over });
  it("only the free check can be forced; the paid film run cannot", () => {
    expect(FORCE_RERUN_STAGES).toEqual(["qa"]);
  });
  it("no_nonce_leaves_every_hash_byte_identical", () => {
    const v = film({ content: { beats: "b" } });
    const old = stageInputHash("render", { prev: "t", beats: "b", narration: "none", scenes: "none" }, {});
    expect(expectedInputHash(v, "render", "t")).toBe(old);
    expect(expectedInputHash({ ...v, nonces: {} }, "render", "t")).toBe(old);
    expect(expectedInputHash({ ...v, nonces: { render: "" } }, "render", "t")).toBe(old);
  });
  it("forcing_the_check_reruns_only_the_check", () => {
    const v = walk(film()).v;
    expect(nextActions(v)[0]?.kind).toBe("done");
    const forced = { ...v, nonces: { qa: "x" } };
    expect(expectedInputHash(forced, "render", v.runs.draft!.inputHash)).toBe(v.runs.render!.inputHash);
    const [a] = nextActions(forced);
    expect(a).toMatchObject({ kind: "enqueue", stage: "qa" });
    const after = { ...forced, runs: { ...forced.runs, qa: { status: "succeeded" as RunStatus, inputHash: (a as { inputHash: string }).inputHash } } };
    expect(nextActions(after)[0]?.kind).toBe("done");
  });
});

describe("a Mango film's route", () => {
  const film = (over: Partial<PipelineView> = {}) => base({ kind: "mango", flags: { requireEvidence: true }, film: true, ...over });

  it("is the plan (then the owner's approval), the film, the check (then the video approval), evidence and publish", () => {
    expect(stagePlan("mango", "short", { requireEvidence: true })).toEqual([
      { stage: "draft", gateAfter: "script", resource: "net" },
      { stage: "render", resource: "render" },
      { stage: "qa", gateAfter: "video", resource: "cpu" },
    ]);
    expect(walk(film()).trail).toEqual(["draft", "gate:script", "render", "qa", "gate:video", "gate:evidence", "gate:publish", "done"]);
  });

  it("does nothing at all for a film video with no film row", () => {
    expect(nextActions(film({ film: false }))).toEqual([]);
    expect(nextActions(film({ film: undefined, content: { script: "s1" } }))).toEqual([]);
  });
});

describe("3D films: a test-picture step between the plan and the render", () => {
  const film = (over: Partial<PipelineView> = {}): PipelineView => base({ kind: "mango", film: true, flags: { requireEvidence: false }, content: { script: "s1", beats: "b1" }, ...over });
  const three = (over: Partial<PipelineView> = {}): PipelineView => film({ flags: { requireEvidence: false, film3d: true }, ...over });

  it("a web film's route and input hashes are exactly as before", () => {
    expect(stagePlan("mango", "short", film().flags)).toEqual([
      { stage: "draft", gateAfter: "script", resource: "net" },
      { stage: "render", resource: "render" },
      { stage: "qa", gateAfter: "video", resource: "cpu" },
    ]);
    // pinned from the build before the 3D step existed: a change here would remake finished films
    const web = film({ content: { script: "s1", beats: "b1", look_frames: "ignored" }, lookFeedback: "ignored" });
    expect(expectedInputHash(web, "draft", null)).toBe(stageInputHash("draft", { params: "p", feedback: "" }, {}));
    expect(expectedInputHash(web, "render", "prev")).toBe(stageInputHash("render", { prev: "prev", beats: "b1", narration: "none", scenes: "none" }, {}));
  });

  it("a 3D film's route has look between draft and render", () => {
    expect(stagePlan("mango", "short", three().flags)).toEqual([
      { stage: "draft", gateAfter: "script", resource: "net" },
      { stage: "look", gateAfter: "look", resource: "net" },
      { stage: "render", resource: "render" },
      { stage: "qa", gateAfter: "video", resource: "cpu" },
    ]);
  });

  it("render is not queued until look is approved", () => {
    const { trail } = walk(three({ content: {} }), { approve: false });
    expect(trail).toEqual(["draft", "gate:script"]);
    const draft = expectedInputHash(three(), "draft", null);
    const look = expectedInputHash(three(), "look", draft);
    const v = three({ approved: new Set<GateId>(["script"]), content: { script: "s1", beats: "b1", look_frames: "l1" }, runs: { draft: { status: "succeeded", inputHash: draft }, look: { status: "succeeded", inputHash: look } } });
    expect(nextActions(v)).toEqual([{ kind: "wait_gate", gate: "look" }]);
    expect(nextActions({ ...v, approved: new Set<GateId>(["script", "look"]) })).toMatchObject([{ kind: "enqueue", stage: "render" }]);
  });

  it("new pictures make the render stale, and a send-back makes new pictures", () => {
    const v = three({ content: { script: "s1", beats: "b1", look_frames: "l1" } });
    expect(expectedInputHash(v, "render", "p")).not.toBe(expectedInputHash({ ...v, content: { ...v.content, look_frames: "l2" } }, "render", "p"));
    expect(expectedInputHash(v, "look", "p")).not.toBe(expectedInputHash({ ...v, lookFeedback: "1:closer" }, "look", "p"));
    expect(expectedInputHash(v, "draft", null)).toBe(expectedInputHash({ ...v, lookFeedback: "1:closer" }, "draft", null));
  });
});
