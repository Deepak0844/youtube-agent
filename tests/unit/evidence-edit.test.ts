import { describe, expect, it } from "vitest";
import { claimsSha, evidenceVerificationProblem, evidenceVerified, parseClaims, seedClaims, sourceUrls } from "@/server/core/evidence-edit";

const sourced = { text: "Sky is blue", kind: "sourced", source_url: "https://example.com/a", quote: "blue" };
const computed = { text: "2+2", kind: "computed", method: "add" };

describe("parseClaims", () => {
  it("accepts both kinds", () => {
    expect(parseClaims([sourced, computed]).ok).toBe(true);
  });
  it("explains what is missing in plain words", () => {
    const r = parseClaims([{ ...sourced, source_url: "ftp://x" }, { ...computed, method: "" }]);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.problems.join(" ")).toMatch(/claim 1.*http/);
    expect(!r.ok && r.problems.join(" ")).toMatch(/claim 2.*computed/);
  });
  it("refuses a non-list and too many claims", () => {
    expect(parseClaims("x").ok).toBe(false);
    expect(parseClaims(Array.from({ length: 41 }, () => computed)).ok).toBe(false);
  });
});

describe("evidenceVerified", () => {
  const claims = [sourced];
  const good = { claims, verification: { at: "t", by: "owner", ok: true, claims_sha: claimsSha(parseClaimsOk(claims)), problems: [], results: [] } };
  function parseClaimsOk(c: unknown[]) {
    const r = parseClaims(c);
    if (!r.ok) throw new Error("bad");
    return r.claims;
  }
  it("is true only for an ok owner verification made for these claims", () => {
    expect(evidenceVerified(good)).toBe(true);
    expect(evidenceVerified({ ...good, claims: [sourced, computed] })).toBe(false); // edited after verifying
    expect(evidenceVerified({ ...good, verification: { ...good.verification, ok: false } })).toBe(false);
    expect(evidenceVerified({ ...good, verification: { ...good.verification, by: "agent" } })).toBe(false);
    expect(evidenceVerified({ claims })).toBe(false);
    expect(evidenceVerified({ claims: [], verification: { ...good.verification } })).toBe(false);
    expect(evidenceVerified(null)).toBe(false);
  });
  it("only an explicit false switches the publish check off; a body that is not an object is refused too", () => {
    expect(evidenceVerificationProblem(true, { claims })).toMatch(/verified/);
    expect(evidenceVerificationProblem(undefined, { claims })).toMatch(/verified/);
    expect(evidenceVerificationProblem(false, { claims })).toBeNull();
    expect(evidenceVerificationProblem(true, good)).toBeNull();
    expect(evidenceVerificationProblem(true, null)).toMatch(/verified/);
    expect(evidenceVerificationProblem(undefined, null)).toMatch(/verified/);
    expect(evidenceVerificationProblem(false, null)).toBeNull();
  });
});

describe("seedClaims / sourceUrls", () => {
  it("uses the script's claims, else one empty computed claim per sentence with a number", () => {
    expect(seedClaims({ evidence: [computed], narration: "x 1." })).toEqual([computed]);
    const s = seedClaims({ evidence: [], narration: "Light is fast. It moves 300000 km each second. Wow! Then 2 things." });
    expect(s.map((c) => c.text)).toEqual(["It moves 300000 km each second.", "Then 2 things."]);
    expect(s.every((c) => c.kind === "computed" && c.method === "")).toBe(true);
  });
  it("lists each source once", () => {
    const r = parseClaims([sourced, sourced, computed]);
    expect(r.ok && sourceUrls(r.claims)).toEqual(["https://example.com/a"]);
  });
});

describe("a kids story and the evidence rule", () => {
  const none = { claims: [] };
  it("a story with no claims has nothing to verify, any other video still needs facts", () => {
    expect(evidenceVerificationProblem(true, none, { story: true })).toBeNull();
    expect(evidenceVerificationProblem(true, none)).toMatch(/no facts yet/);
    expect(evidenceVerificationProblem(true, none, { story: false })).toMatch(/no facts yet/);
  });
  it("a story that does carry a claim must still verify it, and a file-only row is still refused", () => {
    const claims = [{ text: "Sugar causes cavities", kind: "sourced", source_url: "https://example.com/a", quote: "sugar feeds the bacteria that cause cavities" }];
    expect(evidenceVerificationProblem(true, { claims }, { story: true })).toMatch(/verified/);
    expect(evidenceVerificationProblem(true, "not claims", { story: true })).toMatch(/claims that are verified/);
  });
});

