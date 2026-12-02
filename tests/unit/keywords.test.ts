import { describe, expect, it } from "vitest";
import { autocompleteUrl, candidateKeywords, parseAutocomplete, seedQueries } from "@/server/core/keywords";
import { fetchKeywords } from "@/server/providers/keywords";

describe("seedQueries", () => {
  it("uses the topic's core words, plain and with a trailing space, at most 4", () => {
    expect(seedQueries("How a microwave heats food")).toEqual(["microwave heats food", "microwave heats food ", "microwave heats", "microwave heats "]);
  });
  it("gives nothing for a topic with no core words or a tiny one", () => {
    expect(seedQueries("How a")).toEqual([]);
    expect(seedQueries("ab")).toEqual([]);
    expect(seedQueries("")).toEqual([]);
  });
  it("keeps a word's joiner characters together (Malayalam, Hindi)", () => {
    expect(seedQueries("ക്\u200dഷേത്രം എങ്ങനെ")[0]).toContain("\u200d");
  });
  it("works on Tamil words", () => {
    expect(seedQueries("மைக்ரோவேவ் எப்படி வேலை செய்கிறது").length).toBeGreaterThan(0);
  });
});

describe("autocompleteUrl", () => {
  it("encodes the query and sends the language, to the suggest host only", () => {
    const u = new URL(autocompleteUrl("how a lock&x=1", "ta"));
    expect(u.host).toBe("suggestqueries.google.com");
    expect(u.searchParams.get("q")).toBe("how a lock&x=1");
    expect(u.searchParams.get("hl")).toBe("ta");
    expect(u.searchParams.get("ds")).toBe("yt");
    expect(u.searchParams.get("ie")).toBe("utf-8");
  });
});

describe("parseAutocomplete", () => {
  it("reads the suggestions and cleans them", () => {
    expect(parseAutocomplete(JSON.stringify(["q", ["how a lock works", "  how <b>a</b>\u0000 lock  opens ", "x", "y".repeat(81), 5]]))).toEqual(["how a lock works", "how ba/b lock opens"]);
  });
  it("gives [] for anything else", () => {
    for (const b of ["", "nope", "{}", "[]", JSON.stringify(["q"]), JSON.stringify(["q", "x"]), JSON.stringify({ a: 1 })]) expect(parseAutocomplete(b)).toEqual([]);
  });
  it("keeps at most 10 per answer", () => {
    expect(parseAutocomplete(JSON.stringify(["q", Array.from({ length: 30 }, (_, i) => `phrase number ${i}`)]))).toHaveLength(10);
  });
});

describe("candidateKeywords", () => {
  it("puts a phrase seen more than once first, drops repeats ignoring case, and caps", () => {
    expect(candidateKeywords([["a lock", "b lock"], ["B LOCK", "c lock"]])).toEqual(["b lock", "a lock", "c lock"]);
    expect(candidateKeywords([Array.from({ length: 30 }, (_, i) => `phrase ${i}`)], 5)).toHaveLength(5);
  });
});

describe("fetchKeywords", () => {
  it("returns the phrases people type, from all prompts", async () => {
    const seen: string[] = [];
    const out = await fetchKeywords("How a lock works", "en", async (url) => { seen.push(new URL(url).searchParams.get("q")!); return JSON.stringify(["q", ["how a lock works", "lock picking"]]); });
    expect(out).toEqual(["how a lock works", "lock picking"]);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((q) => q.length > 0)).toBe(true);
  });
  it("never throws: a failing or hostile endpoint gives [] and one good prompt still counts", async () => {
    expect(await fetchKeywords("How a lock works", "en", async () => { throw new Error("429"); })).toEqual([]);
    expect(await fetchKeywords("How a lock works", "en", async () => "<html>not json</html>")).toEqual([]);
    let n = 0;
    expect(await fetchKeywords("How a lock works", "en", async () => { if (n++ === 0) return JSON.stringify(["q", ["lock picking"]]); throw new Error("x"); })).toEqual(["lock picking"]);
  });
  it("sends nothing when the topic has no usable words", async () => {
    let calls = 0;
    expect(await fetchKeywords("How a", "en", async () => { calls++; return "[]"; })).toEqual([]);
    expect(calls).toBe(0);
  });
});
