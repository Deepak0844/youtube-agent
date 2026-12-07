import { describe, expect, it } from "vitest";
import { scoreParts, totalScore, type Evidence } from "@/server/core/idea-score";

const video = (n: number, over: Partial<Extract<Evidence, { kind: "video" }>> = {}): Evidence => ({ n, kind: "video", phrase: "p", url: `https://www.youtube.com/shorts/v${n}`, title: "t", views: 1000, subs: null, xMedian: null, ageDays: 60, ...over });
const web: Evidence = { n: 9, kind: "web", phrase: "p", url: "https://example.com/a", title: "t", snippet: "", ageDays: 2 };

describe("scoreParts", () => {
  it("demand_is_the_median_cited_views_on_a_log_scale_1K_to_1M", () => {
    expect(scoreParts([video(1, { views: 1_000_000 })], [], 0).demand).toBe(100);
    expect(scoreParts([video(1, { views: 1000 })], [], 0).demand).toBe(0);
    expect(scoreParts([video(1, { views: 10 }), video(2, { views: 1_000_000 }), video(3, { views: 5_000_000 })], [], 0).demand).toBe(100);
  });
  it("breakout_is_the_best_ratio_with_20x_as_full", () => {
    expect(scoreParts([video(1, { views: 20_000, subs: 1000 })], [], 0).breakout).toBe(100);
    expect(scoreParts([video(1, { xMedian: 25 })], [], 0).breakout).toBe(100);
    expect(scoreParts([video(1)], [], 0).breakout).toBe(0);
  });
  it("room_drops_20_for_each_big_recent_video_on_the_same_phrase", () => {
    const big = [1, 2, 3].map((n) => video(n, { views: 100_000, ageDays: 30 }));
    const other = [video(4, { phrase: "q", views: 900_000, ageDays: 1 }), video(5, { views: 900_000, ageDays: 31 })];
    expect(scoreParts([video(6)], [...big, ...other], 0).room).toBe(40);
  });
  it("a_web_only_idea_has_no_demand_or_breakout", () => {
    expect(scoreParts([web], [web], 80)).toEqual({ demand: 0, breakout: 0, room: 100, fit: 80 });
  });
  it("clamps_fit_and_weighs_the_total", () => {
    expect(scoreParts([], [], 400).fit).toBe(100);
    expect(scoreParts([], [], Number.NaN).fit).toBe(0);
    expect(totalScore({ demand: 80, breakout: 95, room: 70, fit: 95 })).toBe(85);
  });
});
