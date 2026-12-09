import { describe, expect, it } from "vitest";
import { nextSlot, nicheWords, rankBlocks, slotLabel } from "@/server/core/posting-times";

const NOW = new Date("2026-12-08T06:00:00Z"); // 11:30 IST
const v = (id: string, iso: string, views: number, subs: number | null = 1000) => ({ videoId: id, publishedAt: new Date(iso), views, durationS: 40, subs });
const five = (p: string, iso: string, views: number[]) => views.map((n, i) => v(`${p}${i}`, iso, n));

describe("posting times", () => {
  it("ranks IST 2-hour blocks by median, not mean", () => {
    const evening = five("a", "2026-11-20T13:00:00Z", [2000, 2000, 2000, 2000, 2000]); // 18:30 IST
    const viral = five("b", "2026-11-20T03:00:00Z", [1000, 1000, 1000, 1000, 900000]); // 08:30 IST
    expect(rankBlocks([...evening, ...viral], NOW).blocks).toEqual([{ hour: 18, count: 5, median: 2 }, { hour: 8, count: 5, median: 1 }]);
  });
  it("counts a repeated video once and drops thin blocks", () => {
    const four = five("a", "2026-11-20T13:00:00Z", [1, 1, 1, 1]);
    expect(rankBlocks([...four, ...four], NOW)).toEqual({ checked: 4, blocks: [] });
  });
  it("drops hidden, tiny and huge channels and videos too new or old", () => {
    const at = "2026-11-20T13:00:00Z";
    const bad = [v("h", at, 1, null), v("t", at, 1, 10), v("g", at, 1, 200_000), v("n", "2026-12-07T13:00:00Z", 1), v("o", "2026-08-01T13:00:00Z", 1)];
    expect(rankBlocks(bad, NOW).checked).toBe(0);
  });
  it("lets one channel count at most 3 times in a block", () => {
    const one = five("a", "2026-11-20T13:00:00Z", [9, 9, 9, 9, 9]).map((x) => ({ ...x, channelId: "c1" }));
    expect(rankBlocks(one, NOW).blocks).toEqual([]);
    const two = five("b", "2026-11-20T13:00:00Z", [9, 9]).map((x) => ({ ...x, channelId: "c2" }));
    expect(rankBlocks([...one, ...two], NOW).blocks[0]!.count).toBe(5);
  });
  it("keeps a watched channel of any size", () => {
    expect(rankBlocks([{ ...v("w", "2026-11-20T13:00:00Z", 1, 900_000), watched: true }], NOW).checked).toBe(1);
  });
  it("searches topic phrases, never channel names or repeats", () => {
    const names = ["Things Opened", "Myth vs Physics"];
    const keywords = ["3d animation", "things opened", "how it works", "becomes", "myth vs physics", "physics", "#thingsopened", "animation", "engineering facts", "aviation history"];
    expect(nicheWords(keywords, names)).toEqual(["3d animation", "how it works", "engineering facts"]);
  });
  it("pairs single words when there are no phrases", () => {
    expect(nicheWords(["elevators", "inside", "physics", "escalator"], ["Myth vs Physics"])).toEqual(["elevators inside", "physics escalator"]);
  });
  it("fills today when far enough, else tomorrow", () => {
    expect(nextSlot(18, NOW)).toBe("2026-12-08T19:00");
    expect(nextSlot(12, NOW)).toBe("2026-12-08T13:00"); // 90 min ahead
    expect(nextSlot(10, NOW)).toBe("2026-12-09T11:00");
    expect(nextSlot(22, new Date("2026-12-08T18:00:00Z"))).toBe("2026-12-09T23:00"); // 23:30 IST
  });
  it("says where a time came from", () => {
    const b = { hour: 18, count: 18, median: 4.2 };
    expect(slotLabel(b, false)).toBe("7:00 pm IST · 18 similar Shorts, 4.2 views per subscriber");
    expect(slotLabel(b, true)).toBe("7:00 pm IST · 18 similar Shorts, 4.2 views per subscriber · borrowed from YouTube Shorts");
    expect(slotLabel({ hour: 10, count: 5, median: 1 }, false)).toMatch(/^11:00 am IST/);
  });
});
