import { describe, expect, it } from "vitest";
import { overlaps } from "@/server/mango/overlap";

describe("overlapping voice lines", () => {
  it("names the late line, the one it talks over and where it may start", () => {
    expect(overlaps({ n17: 45, n16: 41.95 }, { n16: 5, n17: 4.4 })).toEqual(["voice line n17 starts 1.95 s before n16 ends: start it at 46.95 s or later"]);
  });
  it("allows a hair of slack and says nothing without lengths", () => {
    expect(overlaps({ a: 0, b: 2 }, { a: 2.04, b: 1 })).toEqual([]);
    expect(overlaps({ a: 0, b: 1 }, {})).toEqual([]);
  });
});
