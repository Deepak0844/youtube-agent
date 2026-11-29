import { describe, expect, it } from "vitest";
import { validateScript, beatSchema } from "@/server/core/script-contract";

describe("beat visual brief", () => {
  it("accepts old and new beats", () => {
    expect(beatSchema.safeParse({ id: "a", text: "t" }).success).toBe(true);
    expect(beatSchema.safeParse({ id: "a", text: "t", visual: "a piston in a cylinder", search: ["petrol engine cutaway"] }).success).toBe(true);
    expect(beatSchema.safeParse({ id: "a", search: "x" }).success).toBe(false);
  });
  it("a script with old beats still validates", () => {
    const r = validateScript({ narration: "hi", beats: [{ id: "hook", text: "hi" }], title: "T", evidence: [] }, "en", "long", { requireEvidence: false });
    expect(r.ok).toBe(true);
  });
});
