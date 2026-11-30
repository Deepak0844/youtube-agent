import { describe, expect, it } from "vitest";
import { BASELINE_MS, costByStep, createFilmProgress, filmRenderer, FILM_STEP_LABELS, filmEta, moneyLine, stoppedByLimit } from "@/server/core/film-view";

// What a film's video page says while it is made: step names, how far, how long (in IST), and the money.

const NOW = Date.parse("2026-11-30T15:00:00Z"); // 20:30 IST
const eta = (elapsedMin: number, past: number[] = [], step: "draft" | "render" = "render") => filmEta({ step, startedAt: NOW - elapsedMin * 60_000, now: NOW, pastMs: past.map((m) => m * 60_000) });

describe("film steps and times", () => {
  it("names the steps for what they do", () => {
    expect(FILM_STEP_LABELS).toEqual({ draft: "Research and plan", render: "Make the film", qa: "Check" });
  });
  it("assumes the terminal film's 24 minutes until three films have been timed", () => {
    expect(BASELINE_MS.draft + BASELINE_MS.render).toBe(24 * 60_000);
    expect(eta(1)).toBe("about 20 min left, ready around 8:50 PM IST");
    expect(eta(1, [40, 40])).toBe("about 20 min left, ready around 8:50 PM IST");
    expect(eta(1, [30, 31, 32])).toBe("about 30 min left, ready around 9:00 PM IST");
  });
  it("says when it is taking longer than usual instead of giving a wrong time", () => {
    expect(eta(22)).toBe("taking longer than usual");
    expect(eta(3, [], "draft")).toBe("taking longer than usual");
  });
});

describe("film progress", () => {
  const seen = () => {
    const out: number[] = [];
    return { out, p: createFilmProgress((n) => out.push(n)) };
  };
  it("only rises, and never reaches 100 before the step ends", () => {
    const { out, p } = seen();
    p.voice(0, 4);
    p.voice(4, 4);
    p.milestone("first frames");
    p.milestone("page written"); // an earlier mark again: no step back
    p.milestone("film done");
    p.render(0);
    p.render(100);
    p.milestone("something else");
    expect(out).toEqual([...out].sort((a, b) => a - b));
    expect(new Set(out).size).toBe(out.length);
    expect(out.at(-1)).toBeLessThan(100);
    expect(out[0]).toBeGreaterThan(0);
  });
});

describe("film money", () => {
  it("says what was used against the limit, and that nothing is billed", () => {
    expect(moneyLine(48, 400)).toBe("₹48 of ₹400 (list price; your subscription, nothing is billed)");
  });
  it("adds up the cost of each step by the name the owner reads", () => {
    const row = (step: string, usd: number, minutes: number) => ({ step, usd, minutes, turns: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    expect(costByStep([row("treatment", 0.5, 2), row("build", 2, 10), row("render and check", 0, 3), row("treatment", 0.1, 1), row("fix", 0.2, 1), row("stopped run", 0.3, 0)], 100)).toEqual([
      { label: "Research and plan", inr: 60, minutes: 3 },
      { label: "Drawing and sound", inr: 200, minutes: 10 },
      { label: "Render and checks", inr: 0, minutes: 3 },
      { label: "Fix round", inr: 20, minutes: 1 },
      { label: "A run that was cut off", inr: 30, minutes: 0 },
    ]);
  });
  it("knows a stop by the film's present limit, so Allow more is offered once", () => {
    const err = "Stopped: this film reached about ₹410, over its ₹400 limit.";
    expect(stoppedByLimit(err, 400)).toBe(true);
    expect(stoppedByLimit(err, 500)).toBe(false);
    expect(stoppedByLimit("The AI did not write film/FACTS.md.", 400)).toBe(false);
    expect(stoppedByLimit(null, 400)).toBe(false);
  });
});

describe("the renderer's own progress", () => {
  it("only the final video job moves the film's bar; every small job's 0 to 100 is kept quiet", async () => {
    const moved: number[] = [];
    const heard: string[] = [];
    const inner = {
      async run(c: { progress?(p: number): void }, req: { job: { kind: string } }) { heard.push(req.job.kind); c.progress?.(100); return req.job.kind; },
      async finish(c: { progress?(p: number): void }) { c.progress?.(100); return "done"; },
    };
    const wrapped = filmRenderer(inner, createFilmProgress((n) => moved.push(n)));
    const ctx = { progress: (p: number) => moved.push(p), other: 1 };
    for (const kind of ["stills", "events", "readcheck"]) expect(await wrapped.run(ctx, { job: { kind } })).toBe(kind);
    expect(await wrapped.finish(ctx)).toBe("done");
    expect(moved).toEqual([]);
    await wrapped.run(ctx, { job: { kind: "video" } });
    expect(moved).toHaveLength(1);
    expect(moved[0]).toBeLessThan(100);
    expect(heard).toEqual(["stills", "events", "readcheck", "video"]);
  });
});
