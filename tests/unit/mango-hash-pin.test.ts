import { describe, expect, it } from "vitest";
import { expectedInputHash, nextActions, type PipelineView } from "@/server/core/pipeline-plan";

// Mango input hashes must never change when unrelated code is removed: a changed hash makes a finished film stale, and
// the pipeline would run (and pay for) it again. These are the hashes the app computed on 2026-12-06 (develop ec62e7c2).
const view = (over: Partial<PipelineView> = {}): PipelineView => ({
  kind: "mango", format: "short", film: true, flags: { requireEvidence: false }, paramsHash: "p".repeat(64), feedback: null,
  content: { script: "s".repeat(64), beats: "b".repeat(64), narration: "n".repeat(64), look_frames: "l".repeat(64) },
  runs: {}, approved: new Set(), ...over,
});
const chain = (v: PipelineView) => {
  const draft = expectedInputHash(v, "draft", null);
  const look = expectedInputHash(v, "look", draft);
  const render = expectedInputHash(v, "render", v.flags.film3d ? look : draft);
  const qa = expectedInputHash(v, "qa", render);
  return { draft, look, render, qa };
};

describe("Mango input hashes stay the same", () => {
  it("short, wide, 3D, sent back and forced", () => {
    expect(chain(view())).toMatchSnapshot();
    expect(chain(view({ format: "long" }))).toMatchSnapshot();
    expect(chain(view({ flags: { requireEvidence: false, film3d: true }, lookFeedback: "warmer" }))).toMatchSnapshot();
    expect(chain(view({ feedback: "shorter hook", nonces: { render: "n1" } }))).toMatchSnapshot();
  });
  it("the first action of a new film is the same", () => {
    expect(nextActions(view())).toMatchSnapshot();
  });
});
