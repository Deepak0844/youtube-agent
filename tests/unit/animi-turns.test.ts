import { describe, expect, it } from "vitest";
import { createTurns } from "@/server/animi/queue";

describe("turns", () => {
  it("run one at a time in order, and a failed turn does not stop the next", async () => {
    const t = createTurns();
    const log: string[] = [];
    const slow = t.next(async () => { await new Promise((r) => setTimeout(r, 20)); log.push("a"); });
    const bad = t.next(async () => { log.push("b"); throw new Error("no"); });
    const last = t.next(async () => { log.push("c"); return 7; });
    await slow;
    await expect(bad).rejects.toThrow("no");
    expect(await last).toBe(7);
    expect(log).toEqual(["a", "b", "c"]);
  });
});
