import { describe, expect, it } from "vitest";
import { scriptSuggestion, estimateLabel, forceRerunOffered, fmtDuration, headline, median, currentStep, logTime, publishStep, parseFindings, parseStep, rerunOffered, stepsFor, stageViews, type RunFact } from "@/server/core/video-page-view";

const run = (o: Partial<RunFact>): RunFact => ({ status: "succeeded", createdAt: 0, updatedAt: 0, retryNumber: 0, error: null, percent: null, ...o });
const plan = ["draft", "look", "render", "qa"] as const;
const base = { plan: [...plan], gates: { draft: { gate: "script" as const, when: "after" as const } }, openGate: null, estimates: {}, maxTries: 10, now: 100_000 };

describe("steps (Script, Pictures, Video, Publish)", () => {
  it("old tab names open the step that holds their content", () => {
    for (const [old, step] of [["script", "script"], ["beats", "script"], ["look", "pictures"], ["checks", "video"], ["evidence", "video"], ["qa", "video"], ["sound", "video"], ["titles", "publish"], ["instagram", "publish"], ["publish", "publish"], ["cost", "history"], ["audit", "history"], ["log", "history"]] as const) expect(parseStep(old, "script")).toBe(step);
    expect(parseStep(["cost", "qa"], "script")).toBe("history");
  });
  it("main, nothing or junk opens the current step; nothing throws", () => {
    for (const raw of [undefined, "main", "nope", "__proto__", 7, null]) expect(parseStep(raw, "video")).toBe("video");
  });
});

describe("stepsFor and currentStep", () => {
  const stage = (s: string, state: "pending" | "running" | "done" | "failed" | "needs_you") => ({ stage: s, state });
  const base = { stages: [] as ReturnType<typeof stage>[], hasVideo: false, scriptApproved: false, filmRunning: false, upload: null, uploadPct: null, openGate: null } as const;
  it("a new video: every step to do, opens on Script", () => {
    const steps = stepsFor({ ...base, stages: [stage("draft", "pending"), stage("render", "pending"), stage("qa", "pending")] });
    expect(steps.map((x) => [x.id, x.state])).toEqual([["script", "todo"], ["pictures", "todo"], ["video", "todo"], ["publish", "todo"]]);
    expect(currentStep(steps)).toBe("script");
  });
  it("a script waiting for approval is the step to open", () => {
    const steps = stepsFor({ ...base, stages: [stage("draft", "needs_you")] });
    expect(steps[0]).toMatchObject({ state: "waiting", sub: "Waiting for you" });
    expect(currentStep(steps)).toBe("script");
  });
  it("a film being made is running on Video, and Video is the step to open", () => {
    const steps = stepsFor({ ...base, scriptApproved: true, filmRunning: true });
    expect(steps.map((x) => x.state)).toEqual(["done", "todo", "running", "todo"]);
    expect(currentStep(steps)).toBe("video");
  });
  it("a finished video with nothing published opens on Publish; a failed check shows on Video", () => {
    const made = stepsFor({ ...base, scriptApproved: true, hasVideo: true, stages: [stage("draft", "done"), stage("render", "done"), stage("qa", "done")] });
    expect(made.map((x) => x.state)).toEqual(["done", "done", "done", "todo"]);
    expect(currentStep(made)).toBe("publish");
    const bad = stepsFor({ ...base, scriptApproved: true, hasVideo: true, stages: [stage("render", "done"), stage("qa", "failed")] });
    expect(bad[2]!.state).toBe("failed");
    expect(currentStep(bad)).toBe("video");
  });
  it("publish waits at the publish gate, shows the upload percent, and ends done", () => {
    const m = { ...base, scriptApproved: true, hasVideo: true };
    expect(stepsFor({ ...m, openGate: "publish" })[3]).toMatchObject({ state: "waiting" });
    expect(stepsFor({ ...m, upload: "uploading", uploadPct: 40 })[3]).toMatchObject({ state: "running", sub: "Uploading 40%" });
    const done = stepsFor({ ...m, upload: "uploaded" });
    expect(done[3]).toMatchObject({ state: "done", sub: "Published" });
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

describe("scriptSuggestion", () => {
  it("shows_a_known_kind_with_a_short_reason", () => {
    expect(scriptSuggestion({ suggestedKind: "tsx", suggestedReason: "  Objects explain it.\n" })).toEqual({ kind: "tsx", name: "Custom animation", reason: "Objects explain it." });
    expect(scriptSuggestion({ suggestedKind: "collage", suggestedReason: "x".repeat(400) })!.reason).toHaveLength(160);
  });
  it("drops_anything_unusable", () => {
    for (const bad of [null, undefined, "x", {}, { suggestedKind: "evil", suggestedReason: "r" }, { suggestedKind: "tsx" }, { suggestedKind: "tsx", suggestedReason: "  " }, { suggestedKind: "__proto__", suggestedReason: "r" }]) expect(scriptSuggestion(bad)).toBeNull();
  });
});

