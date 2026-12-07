import { describe, expect, it } from "vitest";
import { scoreParts, totalScore, type Evidence } from "@/server/core/idea-score";

const video = (n: number, over: Partial<Extract<Evidence, { kind: "video" }>> = {}): Evidence => ({ n, kind: "video", phrase: "p", url: `https://www.youtube.com/shorts/v${n}`, title: "t", views: 1000, subs: null, xMedian: null, ageDays: 60, ...over });
const web: Evidence = { n: 9, kind: "web", phrase: "p", url: "https://example.com/a", title: "t", snippet: "", ageDays: 2 };

describe("scoreParts", () => {
  const three = (over: Parameters<typeof video>[1]) => [1, 2, 3].map((n) => video(n, over));
  it("demand_is_views_per_day_on_a_log_scale_100_to_100K", () => {
    expect(scoreParts(three({ views: 1_000_000, ageDays: 10 }), [], 0).demand).toBe(100);
    expect(scoreParts(three({ views: 1000, ageDays: 10 }), [], 0).demand).toBe(0);
    expect(scoreParts(three({ views: 270_000, ageDays: 90 }), [], 0).demand).toBe(49); // 3K a day
    expect(scoreParts(three({ views: 500, ageDays: 0 }), [], 0).demand).toBe(23); // a video from today counts as one day old
  });
  it("breakout_is_full_at_100x_the_channel_size_or_20x_its_usual", () => {
    expect(scoreParts(three({ views: 100_000, subs: 1000 }), [], 0).breakout).toBe(100);
    expect(scoreParts(three({ views: 20_000, subs: 1000 }), [], 0).breakout).toBe(65);
    expect(scoreParts(three({ xMedian: 25 }), [], 0).breakout).toBe(100);
    expect(scoreParts(three({}), [], 0).breakout).toBe(0);
  });
  it("trusts_one_or_two_videos_less_than_three", () => {
    const hit = { views: 9_000_000, subs: 1000, ageDays: 10 };
    expect(scoreParts([video(1, hit)], [], 0)).toMatchObject({ demand: 70, breakout: 70 });
    expect(scoreParts([video(1, hit), video(2, hit)], [], 0)).toMatchObject({ demand: 85, breakout: 85 });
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
