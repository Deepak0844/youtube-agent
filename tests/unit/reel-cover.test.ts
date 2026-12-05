import { describe, expect, it } from "vitest";
import { wrapLines } from "@/app/(app)/videos/[id]/reel-cover";

describe("reel cover text", () => {
  const fits = (s: string) => s.length <= 12;
  it("wraps at word breaks", () => expect(wrapLines("Binary search finds it fast", fits)).toEqual(["Binary", "search finds", "it fast"]));
  it("keeps a word longer than a line on its own line", () => expect(wrapLines("Supercalifragilistic word", fits)).toEqual(["Supercalifragilistic", "word"]));
  it("stops at the cap and marks the cut", () => expect(wrapLines("aa bb cc dd ee ff gg hh ii jj kk ll", fits, 2)).toEqual(["aa bb cc dd", "ee ff gg hh..."]));
  it("gives nothing for empty text", () => expect(wrapLines("   ", fits)).toEqual([]));
});
