import { describe, expect, it } from "vitest";
import type { VideoInfo } from "@/server/core/research";
import { parseChannelSubs, parseSearchVideoIds, rankWinners, winnerKeyword, winnerSearchParams, WINNER_DEFAULTS } from "@/server/core/winners";

const NOW = new Date("2026-12-02T00:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
const video = (id: string, ch: string, views: number, o: Partial<VideoInfo> = {}): VideoInfo => ({ videoId: id, channelId: ch, title: `t ${id}`, tags: [], publishedAt: ago(10), views, durationS: 60, ...o });
const chan = (id: string, subs: number | null, title = id) => ({ id, title, subs });

describe("winnerKeyword", () => {
  it("accepts 3 to 80 characters, cleans markup and refuses the rest", () => {
    expect(winnerKeyword("  how a lock works ")).toBe("how a lock works");
    expect(winnerKeyword("<b>lock</b> picking")).toBe("lock picking");
    for (const bad of ["ab", "  ", "x".repeat(81), 5, null, undefined]) expect(winnerKeyword(bad), String(bad)).toBeNull();
  });
});

describe("winnerSearchParams", () => {
  it("asks for recent Shorts-length videos on the topic, most viewed first, in the language", () => {
    const p = winnerSearchParams("how a lock works", "ta", NOW);
    expect(p).toMatchObject({ type: "video", videoDuration: "short", order: "viewCount", maxResults: "50", q: "how a lock works", relevanceLanguage: "ta" });
    expect(new Date(p.publishedAfter!).getTime()).toBe(NOW.getTime() - WINNER_DEFAULTS.maxAgeDays * 86_400_000);
  });
  it("leaves the language out when it is not one the app knows", () => {
    expect(winnerSearchParams("x lock", "zz", NOW).relevanceLanguage).toBeUndefined();
  });
});

describe("parsers", () => {
  it("reads video ids from a search reply, keeps format-valid unique ones, and gives [] for junk", () => {
    expect(parseSearchVideoIds({ items: [{ id: { videoId: "abc_123-XY" } }, { id: { videoId: "abc_123-XY" } }, { id: { videoId: "bad id!" } }, { id: { kind: "channel" } }, null] })).toEqual(["abc_123-XY"]);
    for (const j of [null, {}, { items: "x" }, 5]) expect(parseSearchVideoIds(j)).toEqual([]);
  });
  it("reads channel sizes, with null for a hidden count or a missing one", () => {
    const out = parseChannelSubs({ items: [
      { id: "UCaaa", snippet: { title: "A <i>x</i>" }, statistics: { subscriberCount: "1200" } },
      { id: "UCbbb", snippet: { title: "B" }, statistics: { subscriberCount: "5", hiddenSubscriberCount: true } },
      { id: "UCccc", snippet: { title: "C" }, statistics: {} }, { id: "bad id", statistics: { subscriberCount: "1" } },
    ] });
    expect(out).toEqual([{ id: "UCaaa", title: "A x", subs: 1200 }, { id: "UCbbb", title: "B", subs: null }, { id: "UCccc", title: "C", subs: null }]);
  });
});

describe("rankWinners", () => {
  it("ranks small channels by views per subscriber, best first", () => {
    const r = rankWinners([video("v1", "A", 1_000_000), video("v2", "B", 20_000), video("v3", "C", 500)], [chan("A", 30_000), chan("B", 200), chan("C", 1000)], NOW);
    expect(r.map((w) => [w.videoId, w.ratio])).toEqual([["v2", 100], ["v1", 33.3], ["v3", 0.5]]);
    expect(r[0]).toMatchObject({ channelTitle: "B", subs: 200, views: 20_000, durationS: 60, ageDays: 10 });
  });
  it("drops big channels, tiny ones, hidden or unknown counts, long videos, old and future videos", () => {
    const vs = [video("big", "BIG", 9e6), video("tiny", "TINY", 9e6), video("hid", "HID", 9e6), video("unk", "UNK", 9e6), video("long", "A", 9e6, { durationS: 181 }), video("zero", "A", 9e6, { durationS: 0 }), video("old", "A", 9e6, { publishedAt: ago(91) }), video("future", "A", 9e6, { publishedAt: ago(-2) }), video("nodate", "A", 9e6, { publishedAt: null }), video("ok", "A", 9e6)];
    const r = rankWinners(vs, [chan("BIG", 60_000), chan("TINY", 10), chan("HID", null), chan("A", 1000)], NOW);
    expect(r.map((w) => w.videoId)).toEqual(["ok"]);
  });
  it("honours the chosen channel-size limit and caps the list", () => {
    expect(rankWinners([video("a", "A", 5000)], [chan("A", 20_000)], NOW, { subsMax: 10_000 })).toEqual([]);
    expect(rankWinners([video("a", "A", 5000)], [chan("A", 20_000)], NOW, { subsMax: 100_000 })).toHaveLength(1);
    const many = Array.from({ length: 60 }, (_, i) => video(`v${i}`, "A", 1000 + i));
    expect(rankWinners(many, [chan("A", 1000)], NOW)).toHaveLength(WINNER_DEFAULTS.shown);
  });
});
