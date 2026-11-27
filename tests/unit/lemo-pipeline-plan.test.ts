import { describe, expect, it } from "vitest";
import { expectedInputHash, nextActions, postStageGates, stagePlan, type PipelineView } from "@/server/core/pipeline-plan";
import type { GateId } from "@/server/core/gates";

const view = (over: Partial<PipelineView> = {}, approved: GateId[] = []): PipelineView => ({
  kind: "lemo", format: "short", flags: { requireEvidence: false, paidGeneration: false }, paramsHash: "p", feedback: null, content: {}, runs: {}, approved: new Set(approved), ...over,
});
const script = { content: { script: "s1" } };

describe("the lemo route", () => {
  it("is only the check, after the owner approves the narration, for a tall or a wide film", () => {
    for (const format of ["short", "long"] as const) {
      expect(stagePlan("lemo", format, view().flags)).toEqual([{ stage: "qa", gateBefore: "script", gateAfter: "video", resource: "cpu" }]);
    }
    expect(postStageGates(stagePlan("lemo", "short", view().flags), view().flags)).toEqual(["video", "publish"]);
  });
  it("does nothing until the film is imported", () => {
    expect(nextActions(view())).toEqual([]);
  });
  it("waits for the script approval, then checks the film", () => {
    expect(nextActions(view(script))).toEqual([{ kind: "wait_gate", gate: "script" }]);
    expect(nextActions(view(script, ["script"]))).toMatchObject([{ kind: "enqueue", stage: "qa" }]);
  });
  it("checks again when a new film is imported", () => {
    expect(expectedInputHash(view(script), "qa", null)).not.toBe(expectedInputHash(view({ content: { script: "s2" } }), "qa", null));
  });
});
