import { describe, expect, it } from "vitest";
import { notSpoken } from "@/server/mango/read-time";

describe("notSpoken", () => {
  const lines = [{ id: "n01", text: "a" }, { id: "n02", text: "b" }];
  it("drops a spoken caption that is only short of reading time, and keeps everything else", () => {
    const out = [
      "BAD n01                at 0.00s   59 chars  need 5.43s  got 4.32s  \"x\"",
      "BAD n02                at 4.00s  never fully visible (its box is outside the frame)  \"x\"",
      "BAD n02                at 9.00s   59 chars  need 5.43s  got 0.40s  \"x\"",
      "BAD title              at 5.20s   14 chars  need 2.43s  got 2.40s  \"x\"",
    ];
    expect(notSpoken(out, lines)).toEqual(out.slice(1));
    expect(notSpoken(out, undefined)).toEqual(out);
  });
});
