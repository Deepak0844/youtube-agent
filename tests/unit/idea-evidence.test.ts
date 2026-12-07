import { describe, expect, it, vi } from "vitest";
import { collectEvidence, QUOTA_KEPT_FOR_UPLOADS, type EvidenceDeps } from "@/server/db/idea-evidence";

const NOW = new Date("2026-11-07T12:00:00Z");
const video = (id: string, views: number, durationS = 40) => ({ videoId: id, channelId: "UCx", title: id, tags: [], publishedAt: new Date("2026-11-05T12:00:00Z"), views, durationS, subs: 100 });
const deps = (over: Partial<EvidenceDeps> = {}): EvidenceDeps => ({
  youtube: async () => ({ ok: true, videos: [video("a", 10), video("b", 99), video("long", 5000, 400)] }),
  web: async () => [{ title: "Page", url: "https://example.com/p", content: "text" }, { title: "Bad", url: "http://example.com/x", content: "" }],
  quotaLeft: async () => 10_000,
  ...over,
});

describe("collectEvidence", () => {
  it("numbers_shorts_by_views_then_https_pages_once_each", async () => {
    const r = await collectEvidence(deps(), ["one", "two"], [], NOW, "Cooking");
    expect(r.evidence.map((e) => [e.n, e.kind, e.title])).toEqual([[1, "video", "b"], [2, "video", "a"], [3, "web", "Page"]]);
    expect(r.evidence[0]).toMatchObject({ url: "https://www.youtube.com/shorts/b", ageDays: 2, subs: 100 });
    expect(r.problems).toEqual([]);
  });
  it("keeps_quota_for_uploads", async () => {
    const youtube = vi.fn();
    const r = await collectEvidence(deps({ youtube, quotaLeft: async () => QUOTA_KEPT_FOR_UPLOADS }), ["one"], [], NOW, "Cooking");
    expect(youtube).not.toHaveBeenCalled();
    expect(r.problems[0]).toContain("kept for uploads");
    expect(r.evidence).toHaveLength(1);
  });
  it("goes_on_when_a_source_fails_and_says_which", async () => {
    const r = await collectEvidence(deps({ web: async () => { throw new Error("down"); }, youtube: async () => ({ ok: false, reason: "Could not sign in to Google." }) }), ["one", "two"], [], NOW, "Cooking");
    expect(r.evidence).toEqual([]);
    expect(r.problems).toEqual(["YouTube search stopped: Could not sign in to Google.", "web search is not available"]);
  });
  it("puts_news_pages_first_and_dates_an_undated_one_as_a_week_old", async () => {
    const r = await collectEvidence(deps(), ["one"], [], NOW, "News");
    expect(r.evidence[0]).toMatchObject({ kind: "web", ageDays: 7 });
  });
});
