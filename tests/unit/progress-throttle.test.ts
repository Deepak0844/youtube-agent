import { afterEach, describe, expect, it, vi } from "vitest";
import { makeProgressThrottle } from "@/server/core/stage-handler";

describe("makeProgressThrottle", () => {
  afterEach(() => vi.useRealTimers());
  it("still writes the newest value after a burst, so the page never stays on an old line", () => {
    vi.useFakeTimers();
    const out: Array<[number, string | undefined]> = [];
    const p = makeProgressThrottle((n, note) => out.push([n, note]), () => Date.now());
    p(14, "voice line 10 of 11"); // written
    vi.advanceTimersByTime(300);
    p(15, "voice line 11 of 11"); // too soon: held
    vi.advanceTimersByTime(300);
    p(15, "The AI is drawing"); // too soon: replaces the held one
    expect(out).toEqual([[14, "voice line 10 of 11"]]);
    vi.advanceTimersByTime(2000);
    expect(out).toEqual([[14, "voice line 10 of 11"], [15, "The AI is drawing"]]);
  });
  it("writes a new line about what is happening even when the percent stays the same", () => {
    const out: Array<[number, string | undefined]> = [];
    let t = 0;
    const p = makeProgressThrottle((n, note) => out.push([n, note]), () => t);
    p(24, "writing 60,000");
    t = 5_000;
    p(24, "writing 61,000");
    t = 10_000;
    p(24, "writing 61,000");
    expect(out).toEqual([[24, "writing 60,000"], [24, "writing 61,000"]]);
  });
  it("writes the first value, skips unchanged and too-soon values", () => {
    let t = 0;
    const out: number[] = [];
    const p = makeProgressThrottle((n) => out.push(n), () => t);
    p(5); // first: written
    t = 500; p(6); // too soon
    t = 2000; p(5.4); // same whole percent as last written
    t = 2100; p(7); // changed and >= 2 s since last write
    t = 4100; p(7); // unchanged
    t = 4200; p(150); // clamped to 100
    t = 6200; p(Number.NaN); // ignored
    expect(out).toEqual([5, 7, 100]);
  });
});
