import { describe, expect, it } from "vitest";
import { validateMetaAppId, validateMetaAppSecret } from "@/server/core/meta-app";

describe("Meta app id", () => {
  it("accepts digits and trims a pasted space", () => {
    expect(validateMetaAppId(" 1234567890 ")).toEqual({ ok: true, value: "1234567890" });
  });
  it("refuses letters without echoing the input", () => {
    const r = validateMetaAppId("abcSECRETish");
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("abcSECRETish");
  });
  it("refuses too short and too long", () => {
    expect(validateMetaAppId("123456789").ok).toBe(false);
    expect(validateMetaAppId("1".repeat(21)).ok).toBe(false);
  });
});

describe("Meta app secret", () => {
  it("accepts 32 hex characters, dropping one pasted newline", () => {
    expect(validateMetaAppSecret("a".repeat(32) + "\n")).toEqual({ ok: true, value: "a".repeat(32) });
  });
  it("refuses 31 characters and non-hex, without echoing", () => {
    expect(validateMetaAppSecret("a".repeat(31)).ok).toBe(false);
    const r = validateMetaAppSecret("z".repeat(32));
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("z".repeat(32));
  });
});
