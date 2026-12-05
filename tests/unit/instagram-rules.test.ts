import { describe, expect, it } from "vitest";
import { confirmText, dueDecision, istInputToDate, MISSED_AFTER_MS, refreshDue, scheduleProblem } from "@/server/core/instagram-rules";

const now = new Date("2026-12-05T05:00:00Z"); // 10:30 IST
const okAcct = { status: "ok" as const, token_expires_at: new Date("2027-01-20T00:00:00Z"), username: "x" };
const ago = (ms: number) => new Date(now.getTime() - ms);

describe("dueDecision", () => {
  it("runs a scheduled post due 2 minutes ago", () => {
    expect(dueDecision({ state: "scheduled", due_at: ago(2 * 60_000) }, okAcct, now)).toEqual({ run: true });
  });
  it("marks a post due 11 minutes ago as missed", () => {
    const d = dueDecision({ state: "scheduled", due_at: ago(11 * 60_000) }, okAcct, now);
    expect(d).toMatchObject({ run: false, becomes: "missed" });
  });
  it("missed boundary is MISSED_AFTER_MS (10 minutes)", () => {
    expect(MISSED_AFTER_MS).toBe(10 * 60_000);
    expect(dueDecision({ state: "scheduled", due_at: ago(MISSED_AFTER_MS) }, okAcct, now)).toEqual({ run: true });
  });
  it("waits for a post due in the future", () => {
    expect(dueDecision({ state: "scheduled", due_at: new Date(now.getTime() + 60_000) }, okAcct, now)).toEqual({ run: false, becomes: null });
  });
  it("blocks when the account needs reconnecting", () => {
    expect(dueDecision({ state: "scheduled", due_at: ago(0) }, { ...okAcct, status: "reconnect" }, now)).toEqual({ run: false, becomes: "blocked", reason: "Reconnect @x in Settings" });
  });
  it("blocks when the login has expired", () => {
    expect(dueDecision({ state: "scheduled", due_at: ago(0) }, { ...okAcct, token_expires_at: ago(1) }, now)).toMatchObject({ run: false, becomes: "blocked" });
  });
  it("leaves any state other than scheduled alone", () => {
    for (const state of ["posting", "posted", "failed", "missed", "blocked", "cancelled", "check_instagram"]) {
      expect(dueDecision({ state, due_at: ago(0) }, okAcct, now)).toEqual({ run: false, becomes: null });
    }
  });
});

describe("scheduleProblem", () => {
  it("refuses a time already past in IST (10:00 IST = 04:30Z)", () => {
    expect(scheduleProblem("2026-12-05T10:00", now)).toMatch(/past/i);
  });
  it("accepts a later time today", () => {
    expect(scheduleProblem("2026-12-05T18:00", now)).toBeNull();
  });
  it("refuses more than 60 days ahead", () => {
    expect(scheduleProblem("2027-02-10T10:00", now)).toMatch(/60 days/);
  });
  it("refuses a malformed value", () => {
    expect(scheduleProblem("tomorrow", now)).toMatch(/date and time/i);
    expect(scheduleProblem("2026-13-05T10:00", now)).toMatch(/date and time/i);
  });
  it("istInputToDate reads the input as IST", () => {
    expect(istInputToDate("2026-12-05T18:00")?.toISOString()).toBe("2026-12-05T12:30:00.000Z");
  });
});

describe("refreshDue", () => {
  it("is true with 9 days left and false with 11", () => {
    expect(refreshDue({ token_expires_at: new Date(now.getTime() + 9 * 86_400_000) }, now)).toBe(true);
    expect(refreshDue({ token_expires_at: new Date(now.getTime() + 11 * 86_400_000) }, now)).toBe(false);
  });
});

describe("confirmText", () => {
  it("says the post is public and cannot be made private", () => {
    expect(confirmText("abc")).toBe("This posts publicly to @abc. It cannot be made private.");
  });
});
