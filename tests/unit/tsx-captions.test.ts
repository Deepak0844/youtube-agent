import { describe, expect, it } from "vitest";
import { tsxCaptionsStatus, tsxCaptionWords } from "@/server/core/tsx-captions";

const W = (word: string, startS: number, endS: number) => ({ word, startS, endS });

describe("tsxCaptionWords / tsxCaptionsStatus", () => {
  it("strips override braces and backslashes and drops unusable words", () => {
    expect(tsxCaptionWords([W("a{\\b1}b", 0, 1), W("", 0, 1), W("x", NaN, 1), W("y", 2, 1)])).toEqual([W("ab1b", 0, 1)]);
  });
  it("says why captions are missing", () => {
    expect(tsxCaptionsStatus([W("hi", 0, 1)])).toBe("in_render");
    expect(tsxCaptionsStatus(undefined)).toMatch(/^none \(no word times/);
    expect(tsxCaptionsStatus([])).toMatch(/^none \(/);
    expect(tsxCaptionsStatus([W("", 0, 1)])).toMatch(/^none \(the stored word times are unusable\)/);
  });
});
