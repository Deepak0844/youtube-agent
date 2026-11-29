import { describe, expect, it } from "vitest";
import { estimateBeatTimes, withTimeEstimates } from "@/server/core/beat-times";
import { validateScript } from "@/server/core/script-contract";
import { wordRange } from "@/server/core/lang";

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
const script = (ids: string[]) => ({ narration: words(wordRange("en").min), beats: ids.map((id) => ({ id })), title: "T", evidence: [{ text: "c", kind: "computed", method: "m" }] });
describe("validateScript beat estimates", () => {
  it("still allows est_start/est_end", () => {
    const s = script(["hook", "reveal", "loop"]);
    const withEst = { ...s, beats: s.beats.map((b) => ({ ...b, est_start: 0, est_end: 2 })) };
    expect(validateScript(withEst, "en", "short", { kind: "collage" }).ok).toBe(true);
  });
});

describe("timing estimates", () => {
  it("2.7 words/sec, end reaches the next start", () => {
    const t = estimateBeatTimes([words(27), words(27), words(27)]);
    expect(t[0]).toEqual({ est_start: 0, est_end: 10 });
    expect(t[1]).toEqual({ est_start: 10, est_end: 20 });
    expect(t[2]).toEqual({ est_start: 20, est_end: 30 });
  });
  it("adds fields only when all beats have text", () => {
    expect(withTimeEstimates([{ id: "a", text: "x y" }])[0]).toMatchObject({ id: "a", est_start: 0 });
    expect(withTimeEstimates([{ id: "a" }])[0]).toEqual({ id: "a" });
  });
});
