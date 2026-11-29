import { describe, expect, it } from "vitest";
import { draftClaims, MAX_CLAIMS } from "@/server/core/evidence-edit";

describe("draftClaims (a lemo session's evidence.json, untrusted)", () => {
  it("keeps complete claims, and an incomplete one with its blank left blank", () => {
    expect(draftClaims({ claims: [
      { text: "A", kind: "sourced", source_url: "https://a.example/x", quote: "the exact words" },
      { text: "B", kind: "sourced", source_url: "https://b.example/", quote: "" },
      { text: "C", kind: "computed", method: "60 x 1.6" },
    ] })).toEqual([
      { text: "A", kind: "sourced", source_url: "https://a.example/x", quote: "the exact words" },
      { text: "B", kind: "sourced", source_url: "https://b.example/", quote: "" },
      { text: "C", kind: "computed", method: "60 x 1.6" },
    ]);
  });
  it("drops extra fields, so a file can never say it is verified, and blanks a link that is not http(s)", () => {
    expect(draftClaims({ verification: { ok: true }, claims: [{ text: "A", kind: "sourced", source_url: "javascript:alert(1)", quote: 7, verified: true }] }))
      .toEqual([{ text: "A", kind: "sourced", source_url: "", quote: "" }]);
  });
  it("skips entries with no claim text, and caps the count and the length", () => {
    expect(draftClaims({ claims: [null, "x", { kind: "computed" }, { text: "  " }] })).toEqual([]);
    const many = draftClaims({ claims: Array.from({ length: MAX_CLAIMS + 5 }, () => ({ text: "y".repeat(5000), kind: "computed" })) });
    expect(many).toHaveLength(MAX_CLAIMS);
    expect(many[0]!.text).toHaveLength(2000);
  });
  it("gives no claims for any other shape", () => {
    for (const raw of [null, 5, [], { claims: "x" }]) expect(draftClaims(raw)).toEqual([]);
  });
});
