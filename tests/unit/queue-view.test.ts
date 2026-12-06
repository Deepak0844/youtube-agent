import { describe, expect, it } from "vitest";
import { cutStages } from "@/ui/domain/queue-strip";
import { visibleAreas } from "@/ui/shell/nav-config";

const states = (s: ReturnType<typeof cutStages>) => s.map((x) => `${x.key}:${x.state}`).join(" ");

describe("cutStages", () => {
  it("holds the draft segment at the script gate and leaves the rest waiting", () => {
    const s = cutStages({ runs: { draft: "succeeded" }, openGate: "script", upload: null });
    expect(states(s)).toBe("draft:held look:todo render:todo check:todo review:todo publish:todo");
    expect(s[0]!.gate).toBe("script");
  });
  it("a 3D film holds Look at the test-picture gate with the draft done", () => {
    expect(states(cutStages({ runs: { draft: "succeeded", look: "succeeded" }, openGate: "look", upload: null }))).toBe("draft:done look:held render:todo check:todo review:todo publish:todo");
  });
  it("a 2D film skips Look: once the drawing starts, Look reads as done", () => {
    expect(states(cutStages({ runs: { draft: "succeeded", render: "running" }, openGate: null, upload: null }))).toBe("draft:done look:done render:running check:todo review:todo publish:todo");
  });
  it("the video and evidence gates hold Review with every earlier segment done; publish holds Publish", () => {
    const early = "draft:done look:done render:done check:done";
    expect(states(cutStages({ runs: { qa: "succeeded" }, openGate: "video", upload: null }))).toBe(`${early} review:held publish:todo`);
    expect(states(cutStages({ runs: { qa: "succeeded" }, openGate: "evidence", upload: null }))).toBe(`${early} review:held publish:todo`);
    expect(states(cutStages({ runs: { qa: "succeeded" }, openGate: "publish", upload: null }))).toBe(`${early} review:done publish:held`);
  });
  it("gates of the removed routes (outline, cost) hold nothing", () => {
    for (const g of ["outline", "cost"] as const) expect(cutStages({ runs: { draft: "succeeded" }, openGate: g, upload: null }).some((x) => x.state === "held")).toBe(false);
  });
  it("shows a running stage, a failed stage and a parked stage", () => {
    expect(states(cutStages({ runs: { draft: "succeeded", render: "running" }, openGate: null, upload: null }))).toContain("render:running");
    expect(states(cutStages({ runs: { draft: "succeeded", render: "failed" }, openGate: null, upload: null }))).toContain("render:failed");
    expect(states(cutStages({ runs: { draft: "succeeded", render: "needs_decision" }, openGate: null, upload: null }))).toContain("render:held");
  });
  it("shorts and long videos have the same steps", () => {
    const i = { runs: { draft: "succeeded" }, openGate: "script", upload: null } as const;
    expect(cutStages(i, "long")).toEqual(cutStages(i, "short"));
  });
  it("tracks the upload on the Publish segment", () => {
    const last = (u: Parameters<typeof cutStages>[0]["upload"]) => cutStages({ runs: { qa: "succeeded" }, openGate: null, upload: u })[5]!.state;
    expect(last("publish_approved")).toBe("running");
    expect(last("uploaded")).toBe("done");
    expect(last("upload_failed")).toBe("failed");
  });
});

describe("navigation", () => {
  it("the nav lists /queue", () => {
    const hrefs = visibleAreas().flatMap((a) => a.items.map((i) => i.href));
    expect(hrefs).toContain("/queue");
  });
});
