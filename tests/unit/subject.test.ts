import { describe, expect, it } from "vitest";
import { needsSubject, nextSubject, subjectDone, type SubjectModel } from "@/server/models/subject";

const model: SubjectModel = { id: "nasa:rover", source: "nasa", name: "Rover", author: "NASA", licence: "public domain", url: "https://x", triangles: 10, size: [1, 1, 1], pieces: [], smallPieces: 0, pictures: [] };
const trying = { status: "trying" as const, id: "nasa:rover", words: "rover", stageRunId: "r1" };

describe("nextSubject", () => {
  it("starts trying from nothing", () => {
    expect(nextSubject(null, { do: "try", id: "nasa:rover", words: "rover", stageRunId: "r1" })).toEqual(trying);
  });
  it("refuses a second try while one is being prepared", () => {
    expect(nextSubject(trying, { do: "try", id: "nasa:other", words: "x", stageRunId: "r2" })).toBe("A model is already being prepared.");
  });
  it("is ready only from trying with the same id", () => {
    expect(nextSubject(trying, { do: "ready", model })).toEqual({ status: "ready", model });
    expect(nextSubject(trying, { do: "ready", model: { ...model, id: "nasa:other" } })).toBe("That model was not being prepared.");
    expect(nextSubject(null, { do: "ready", model })).toBe("That model was not being prepared.");
  });
  it("fails only from trying", () => {
    expect(nextSubject(trying, { do: "fail", id: "nasa:rover", message: "no" })).toEqual({ status: "failed", id: "nasa:rover", message: "no" });
    expect(nextSubject(null, { do: "fail", id: "nasa:rover", message: "no" })).toBe("That model was not being prepared.");
  });
  it("confirms only a ready model", () => {
    expect(nextSubject({ status: "ready", model }, { do: "confirm" })).toEqual({ status: "chosen", model });
    expect(nextSubject(null, { do: "confirm" })).toBe("Pick a model first.");
    expect(nextSubject(trying, { do: "confirm" })).toBe("Pick a model first.");
  });
  it("chooses code from anything but trying, trimming and cutting the reason", () => {
    expect(nextSubject(null, { do: "code", reason: "  none fit  " })).toEqual({ status: "code", reason: "none fit" });
    expect((nextSubject({ status: "ready", model }, { do: "code", reason: "x".repeat(400) }) as { reason: string }).reason).toHaveLength(300);
    expect(nextSubject(trying, { do: "code", reason: "" })).toBe("A model is already being prepared.");
  });
  it("clears to nothing", () => {
    expect(nextSubject({ status: "chosen", model }, { do: "clear" })).toBeNull();
  });
});

describe("needsSubject and subjectDone", () => {
  const film = (style: string, kit: 2 | undefined, source: string | null) => ({ brief: { style }, state: { ...(kit && { kit }) }, sourceVideoId: source }) as never;
  it("only a kit-2 Anything in 3D main film needs a subject", () => {
    expect(needsSubject(film("anything-3d", 2, null))).toBe(true);
    expect(needsSubject(film("anything-3d", undefined, null))).toBe(false);
    expect(needsSubject(film("anything-3d", 2, "main"))).toBe(false);
    expect(needsSubject(film("explainer", undefined, null))).toBe(false);
  });
  it("chosen and code are done", () => {
    expect(subjectDone({ status: "chosen", model })).toBe(true);
    expect(subjectDone({ status: "code", reason: "" })).toBe(true);
    expect(subjectDone({ status: "ready", model })).toBe(false);
    expect(subjectDone(null)).toBe(false);
  });
});
