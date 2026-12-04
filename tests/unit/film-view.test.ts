import { describe, expect, it } from "vitest";
import { BASELINE_MS, costByStep, createFilmProgress, filmRenderer, FILM_STEP_LABELS, filmEta, moneyLine, stoppedByLimit, memoryNote } from "@/server/core/film-view";

// What a film's video page says while it is made: step names, how far, how long (in IST), and the money.

const NOW = Date.parse("2026-11-30T15:00:00Z"); // 20:30 IST
const eta = (elapsedMin: number, past: number[] = [], step: "draft" | "render" = "render") => filmEta({ step, startedAt: NOW - elapsedMin * 60_000, now: NOW, pastMs: past.map((m) => m * 60_000) });

describe("film steps and times", () => {
  it("names the steps for what they do", () => {
    expect(FILM_STEP_LABELS).toEqual({ draft: "Research and plan", look: "Test pictures", render: "Make the film", qa: "Check" });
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

// Paid run 3 stood at 14% for 12 minutes: the bar moved only when the AI chose to report. These use what the app sees.
describe("film progress from what the app sees", () => {
  const seen = () => {
    const out: Array<[number, string]> = [];
    return { out, p: createFilmProgress((n, note) => out.push([n, note])) };
  };
  it("says the drawing step started right after the voice, before the AI writes anything", () => {
    const { out, p } = seen();
    p.voice(13, 14);
    p.step("build");
    expect(out.at(-1)).toEqual([15, "The AI is drawing the film and its sound; this can be quiet for 10 minutes or more"]);
    p.step("fix");
    expect(out.at(-1)![1]).toBe("The AI is fixing what the checks found");
  });
  it("does not push the bar when the research step starts", () => {
    const { out, p } = seen();
    p.step("treatment");
    expect(out).toEqual([]);
  });
  it("moves and says so while the AI writes for minutes with no tool call", () => {
    const { out, p } = seen();
    p.voice(13, 14);
    for (let chars = 5_000; chars <= 60_000; chars += 5_000) p.writing("reply-1", chars);
    expect(out.at(-1)).toEqual([24, "The AI is working: about 60,000 characters written so far"]);
    expect(new Set(out.map(([n]) => n)).size).toBeGreaterThan(5);
    p.writing("reply-2", 9_000);
    expect(out.at(-1)).toEqual([24, "The AI is working: about 69,000 characters written so far"]);
  });
  it("each tool the AI uses moves the bar and names what is happening, with no report from the AI", () => {
    const { out, p } = seen();
    p.tool("events");
    p.tool("contact_sheet");
    p.tool("readcheck");
    p.tool("readcheck");
    p.tool("sound_check");
    expect(out).toEqual([[35, "Timing the film"], [50, "Looking at frames of the film"], [60, "Checking that the on-screen text can be read"], [61, "Checking that the on-screen text can be read"], [68, "Checking the sound"]]);
    for (let i = 0; i < 40; i++) p.tool("contact_sheet");
    expect(out.at(-1)![0]).toBe(74); // below the final render, however many checks are made
    p.render(50);
    expect(out.at(-1)).toEqual([86, "Rendering the final video: 50%"]);
  });
  it("shows the voice line being recorded, and keeps quiet about tools it does not know", () => {
    const { out, p } = seen();
    p.voice(0, 14);
    p.tool("milestone");
    expect(out).toEqual([[5, "Recording the voice: line 1 of 14"]]);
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

describe("the final render's line", () => {
  it("carries the renderer's own ready time", () => {
    const out: Array<[number, string]> = [];
    createFilmProgress((p, n) => out.push([p, n])).render(40, "ready around 9:20 PM IST");
    expect(out.at(-1)![1]).toBe("Rendering the final video: 40%, ready around 9:20 PM IST");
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

describe("the note about the AI's one-hour memory", () => {
  const ended = new Date("2026-12-04T14:59:00Z"); // 8:29 PM IST

  it("names the time to act before, in IST", () => {
    expect(memoryNote(ended, new Date("2026-12-04T15:10:00Z"), "Approve or send back")).toBe("Approve or send back before 9:29 PM IST if you can: the AI keeps this film's work in memory for one hour. Later, the next step first costs more (it was about ₹100 late in one film).");
  });

  it("says so once the hour is over", () => {
    expect(memoryNote(ended, new Date("2026-12-04T15:59:00Z"), "Approve or send back")).toBe("The AI's one-hour memory of this film ended at 9:29 PM IST, so the next step will first cost more (it was about ₹100 late in one film).");
  });

  it("is silent when the film has had no AI run", () => {
    expect(memoryNote(null, new Date(), "Approve or send back")).toBeNull();
  });
});
