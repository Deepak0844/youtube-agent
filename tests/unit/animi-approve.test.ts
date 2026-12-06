import { describe, expect, it } from "vitest";
import { approveBudget } from "@/server/mango/deps";

// The owner's approval of picture money is the budget typed on the form, in rupees, at the film's rate.
const need = (totalAfterMicroUsd: number) => ({ spentMicroUsd: 0, thisMicroUsd: 250_000, totalAfterMicroUsd, images: 0 });

describe("approveBudget", () => {
  it("approves a picture that fits and answers the whole budget", async () => {
    // ₹950.5 at ₹95.05 a dollar is $10
    expect(await approveBudget(951, 95.05)(need(250_000))).toBe(Math.floor((951 / 95.05) * 1_000_000));
  });
  it("refuses a picture that would pass the budget, and any film with no budget", async () => {
    expect(await approveBudget(100, 100)(need(1_000_001))).toBe(0); // ₹100 at ₹100 = $1
    expect(await approveBudget(100, 100)(need(1_000_000))).toBe(1_000_000);
    expect(await approveBudget(undefined, 100)(need(1))).toBe(0);
  });
});
