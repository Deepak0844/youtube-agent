import { describe, expect, it } from "vitest";
import { claimsOf, parseClaims } from "@/server/core/evidence-edit";
import { scriptSchema } from "@/server/core/script-contract";
import { factClaims, factRows, filmScript } from "@/server/mango/content";
import { PROMPTS } from "@/server/mango/prompts";

// A film's plan becomes the studio's script, beats and facts. Nothing in the facts may vanish without the owner seeing it.

const NOTE = "Film's note (not copied from the page): ";

describe("factClaims", () => {
  it("a sourced fact keeps its first link, and its note is never shown as a quote from the page", () => {
    expect(factClaims("- Water absorbs the waves | sourced | https://a.example/x https://b.example/y | A maker says so")).toEqual({
      claims: [{ text: "Water absorbs the waves", kind: "sourced", source_url: "https://a.example/x", quote: `${NOTE}A maker says so` }],
      skipped: [],
    });
  });
  it("a calculated fact keeps its sum; a typical one says so and keeps the links", () => {
    expect(factClaims("- 12 cm waves | calculated | https://a.example | 300 / 2.45 = 122 mm\n- About 700 W | typical | https://a.example, https://b.example | sources differ").claims).toEqual([
      { text: "12 cm waves", kind: "computed", method: "300 / 2.45 = 122 mm" },
      { text: "About 700 W", kind: "computed", method: "Typical figure; sources may differ. Links: https://a.example, https://b.example. sources differ" },
    ]);
  });
  it("a sourced fact with no link says so; empty notes still leave a usable claim", () => {
    expect(factClaims("- A | sourced | none | \n- B | calculated | | \n- C | sourced | https://c.example |").claims).toEqual([
      { text: "A", kind: "computed", method: "No link given." },
      { text: "B", kind: "computed", method: "No sum given." },
      { text: "C", kind: "sourced", source_url: "https://c.example", quote: `${NOTE}no note` },
    ]);
  });
  it("lists every fact line it cannot use, word for word, including those past the 40th", () => {
    const many = Array.from({ length: 42 }, (_, i) => `- fact ${i} | calculated | | sum`).join("\n");
    const r = factClaims(`# Facts\n- only two parts | sourced\n- X | guessed | https://a.example | note\n${many}\nGaps:\n- could not confirm the price`);
    expect(r.claims).toHaveLength(40);
    expect(r.skipped).toEqual(["- only two parts | sourced", "- X | guessed | https://a.example | note", "- fact 40 | calculated | | sum", "- fact 41 | calculated | | sum"]);
  });
  it("the gaps list and a topic with no facts are not facts", () => {
    expect(factClaims("No facts needed.")).toEqual({ claims: [], skipped: [] });
    expect(factClaims("Gaps:\n- nothing | sourced | https://a.example | x")).toEqual({ claims: [], skipped: [] });
  });
  it("every claim it makes is one the facts screen accepts", () => {
    const r = factClaims("- a | sourced | https://a.example | n\n- b | typical | | \n- c | sourced | ftp://x | n");
    expect(parseClaims(r.claims).ok).toBe(true);
    expect(claimsOf({ claims: r.claims })).toHaveLength(3);
  });
});

describe("filmScript", () => {
  const lines = [{ id: "n01", text: "No flame here." }, { id: "n02", text: "It runs at 12 cm.", say: "It runs at twelve centimetres." }];
  it("is a script the studio accepts, and carries the lines, the treatment and the facts the owner approves", () => {
    const s = filmScript("How a microwave heats food", lines, "# Treatment", "- a | calculated | | sum\n- bad line", null);
    expect(scriptSchema.safeParse(s).success).toBe(true);
    expect(s).toMatchObject({
      title: "How a microwave heats food", narration: "No flame here. It runs at 12 cm.",
      beats: [{ id: "n01", text: "No flame here." }, { id: "n02", text: "It runs at 12 cm." }],
      evidence: [{ text: "a", kind: "computed", method: "sum" }], lines, treatment: "# Treatment", skippedFacts: ["- bad line"], revision: null,
    });
    expect(s.facts).toContain("- a | calculated");
  });
  it("drops NUL characters (the database refuses them) and cuts a very long title", () => {
    const s = filmScript("t".repeat(300), lines, "a\u0000b", "x\u0000", "r1");
    expect(JSON.stringify(s)).not.toContain("\\u0000");
    expect(s.title.length).toBeLessThanOrEqual(100);
    expect(s.revision).toBe("r1");
  });
});

describe("the research instructions", () => {
  it("keep the links within what the facts screen can check", () => {
    expect(PROMPTS.treatment()).toContain("at most 10 different links");
  });
});

describe("factRows (the table the owner approves)", () => {
  it("keeps claim, label, note, and as links only http and https addresses", () => {
    expect(factRows("- A | sourced | https://a.example/x, http://b.example | why\n- <script>alert(1)</script> | typical | javascript:alert(1) data:text/html,x | note | with a bar")).toEqual({
      rows: [
        { claim: "A", label: "sourced", links: ["https://a.example/x", "http://b.example"], linkText: "", note: "why" },
        { claim: "<script>alert(1)</script>", label: "typical", links: [], linkText: "javascript:alert(1) data:text/html,x", note: "note | with a bar" },
      ],
      skipped: [],
    });
  });
});
