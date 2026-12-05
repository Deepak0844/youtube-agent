import { describe, expect, it } from "vitest";
import { scriptSuggestion, estimateLabel, forceRerunOffered, fmtDuration, headline, median, groupsFor, logTime, publishStep, parseFindings, parseGroup, rerunOffered, stageViews, type RunFact } from "@/server/core/video-page-view";

const run = (o: Partial<RunFact>): RunFact => ({ status: "succeeded", createdAt: 0, updatedAt: 0, retryNumber: 0, error: null, percent: null, ...o });
const plan = ["draft", "look", "render", "qa"] as const;
const base = { plan: [...plan], gates: { draft: { gate: "script" as const, when: "after" as const } }, openGate: null, estimates: {}, maxTries: 10, now: 100_000 };

describe("groups (four tabs)", () => {
  const all = groupsFor({ state: "made" });
  it("old tab names open their group", () => {
    expect(all.map((g) => g.id)).toEqual(["main", "publish", "checks", "history"]);
    for (const [old, group] of [["script", "main"], ["beats", "main"], ["titles", "publish"], ["instagram", "publish"], ["evidence", "checks"], ["qa", "checks"], ["sound", "checks"], ["cost", "history"], ["audit", "history"], ["log", "history"], ["publish", "publish"]] as const) expect(parseGroup(old, all)).toBe(group);
    expect(parseGroup(["cost", "qa"], all)).toBe("history");
  });
  it("unknown opens main", () => {
    expect(parseGroup(undefined, all)).toBe("main");
    expect(parseGroup("nope", all)).toBe("main");
    expect(parseGroup("__proto__", all)).toBe("main");
  });
  it("before a video, publish and checks show only when asked for or they have content", () => {
    expect(groupsFor({ state: "plan" })).toEqual([{ id: "main", label: "Plan" }, { id: "history", label: "History" }]);
    expect(groupsFor({ state: "making", asked: "qa" }).map((g) => g.id)).toEqual(["main", "checks", "history"]);
    expect(groupsFor({ state: "making", publish: true }).map((g) => g.id)).toEqual(["main", "publish", "history"]);
    expect(groupsFor({ state: "making" })[0]!.label).toBe("Script and pictures");
    expect(all[0]!.label).toBe("Video and script");
  });
});

describe("publishStep", () => {
  it("waits at the evidence or publish gate and is done only after the upload", () => {
    expect(publishStep(null, null)).toBe("todo");
    expect(publishStep(null, "video")).toBe("todo");
    expect(publishStep(null, "evidence")).toBe("waiting");
    expect(publishStep(null, "publish")).toBe("waiting");
    expect(publishStep("uploading", null)).toBe("running");
    expect(publishStep("uploaded", null)).toBe("done");
    expect(publishStep("upload_failed", null)).toBe("failed");
  });
});

describe("logTime", () => {
  it("log times are IST", () => {
    expect(logTime(new Date("2026-12-01T20:00:05Z"))).toBe("01:30:05");
  });
});

describe("median / estimate", () => {
  it("needs at least 3 samples, never invents", () => {
    expect(median([])).toBeNull();
    expect(median([5, 9])).toBeNull();
    expect(median([30, 10, 20])).toBe(20);
    expect(median([40, 10, 20, 30])).toBe(25);
    expect(estimateLabel(null)).toBe("no estimate yet");
    expect(estimateLabel(125_000)).toBe("about 2 min");
  });
  it("formats durations", () => {
    expect(fmtDuration(4_000)).toBe("4 s");
    expect(fmtDuration(90 * 60_000)).toBe("1 h 30 min");
  });
});

describe("stageViews", () => {
  it("maps run statuses to the five plain states", () => {
    const v = stageViews({ ...base, runs: { draft: run({}), look: run({ status: "running", createdAt: 40_000 }), render: run({ status: "failed", error: "boom" }) }, estimates: { look: 100_000 } });
    expect(v.map((s) => s.state)).toEqual(["done", "running", "failed", "pending"]);
    expect(v[1]!.timeLeft).toBe("about 40 s left");
    expect(v[2]!.detail).toBe("boom");
    expect(v[3]!.detail).toBe("Not started");
  });
  it("shows percent and retry in plain words", () => {
    const v = stageViews({ ...base, runs: { qa: run({ status: "running", percent: 40 }), render: run({ status: "queued", retryNumber: 2 }) } });
    expect(v[3]!.detail).toBe("Checking quality 40%");
    expect(v[3]!.percent).toBe(40);
    expect(v[2]!.state).toBe("running");
    expect(v[2]!.detail).toBe("Waiting on the provider, retry 2 of 10");
  });
  it("marks the stage whose gate is open as needs you", () => {
    const v = stageViews({ ...base, runs: { draft: run({}) }, openGate: "script" });
    expect(v[0]!.state).toBe("needs_you");
    expect(v[0]!.detail).toBe("Waiting for your OK on the script");
    expect(headline(v, "waiting")).toBe("Waiting for you: Draft");
  });
  it("treats parked and cancelled runs honestly", () => {
    const v = stageViews({ ...base, runs: { draft: run({ status: "needs_decision" }), look: run({ status: "cancelled" }) } });
    expect(v[0]!.state).toBe("needs_you");
    expect(v[1]!.state).toBe("failed");
    expect(v[1]!.detail).toBe("Cancelled");
  });
});

describe("rerun", () => {
  it("is offered only for a failed or cancelled stage of a live video", () => {
    expect(rerunOffered("failed", "active")).toBe(true);
    expect(rerunOffered("cancelled", "waiting")).toBe(true);
    expect(rerunOffered("succeeded", "active")).toBe(false);
    expect(rerunOffered("failed", "cancelled")).toBe(false);
    expect(rerunOffered(undefined, "active")).toBe(false);
  });
  it("a forced re-run is offered only for the finished free check of a live, idle, not uploaded video", () => {
    expect(forceRerunOffered("qa", "succeeded", "active")).toBe(true);
    expect(forceRerunOffered("qa", "succeeded", "waiting")).toBe(true);
    expect(forceRerunOffered("render", "succeeded", "active")).toBe(false); // the paid film run
    expect(forceRerunOffered("draft", "succeeded", "active")).toBe(false);
    expect(forceRerunOffered("qa", "failed", "active")).toBe(false);
    expect(forceRerunOffered("qa", "succeeded", "cancelled")).toBe(false);
    expect(forceRerunOffered("qa", "succeeded", "active", true)).toBe(false);
    expect(forceRerunOffered("qa", "succeeded", "active", false, true)).toBe(false);
  });
});

describe("parseFindings", () => {
  it("keeps valid findings, drops junk", () => {
    expect(parseFindings([{ id: "a", severity: "warn", text: "t" }, { id: 1 }, null, { id: "b", severity: "bogus", text: "x" }])).toEqual([{ id: "a", severity: "warn", text: "t" }]);
    expect(parseFindings("x")).toEqual([]);
  });
});

describe("stepBar (UI redesign step bar)", async () => {
  const { stepBar } = await import("@/server/core/video-page-view");
  const s = (label: string, state: "pending" | "running" | "done" | "failed" | "needs_you") => ({ label, state });
  it("a short at the review gate: done steps, the gate waiting, the rest to do", () => {
    expect(stepBar([s("Draft", "done"), s("Narration", "done"), s("Render", "done"), s("Check", "needs_you"), s("Publish", "pending")])).toEqual([
      { label: "Draft", state: "done" },
      { label: "Narration", state: "done" },
      { label: "Render", state: "done" },
      { label: "Check", state: "waiting" },
      { label: "Publish", state: "todo" },
    ]);
  });
  it("a long video with a failed render and a running step keeps both visible", () => {
    expect(stepBar([s("Outline", "done"), s("Render", "failed"), s("Sound", "running")]).map((x) => x.state)).toEqual(["done", "failed", "running"]);
  });
});

describe("scriptSuggestion", () => {
  it("shows_a_known_kind_with_a_short_reason", () => {
    expect(scriptSuggestion({ suggestedKind: "tsx", suggestedReason: "  Objects explain it.\n" })).toEqual({ kind: "tsx", name: "Custom animation", reason: "Objects explain it." });
    expect(scriptSuggestion({ suggestedKind: "collage", suggestedReason: "x".repeat(400) })!.reason).toHaveLength(160);
  });
  it("drops_anything_unusable", () => {
    for (const bad of [null, undefined, "x", {}, { suggestedKind: "evil", suggestedReason: "r" }, { suggestedKind: "tsx" }, { suggestedKind: "tsx", suggestedReason: "  " }, { suggestedKind: "__proto__", suggestedReason: "r" }]) expect(scriptSuggestion(bad)).toBeNull();
  });
});

