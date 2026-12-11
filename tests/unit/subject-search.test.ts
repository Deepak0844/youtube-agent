import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findSubjects, pickOffered, subjectWords } from "@/server/models/subject-search";
import type { SourceDeps } from "@/server/models/sources";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
const fake = (fetched: string[], assets: Record<string, unknown>): SourceDeps => ({
  getKey: async () => null,
  fetch: async (url) => {
    fetched.push(url);
    if (url.startsWith("https://api.polyhaven.com/assets")) return Response.json(assets);
    if (url.startsWith("https://cdn.polyhaven.com/")) return new Response(PNG, { headers: { "content-type": "image/png" } });
    return new Response("no", { status: 404 });
  },
});
const chairs = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`chair_${i}`, { name: `Wooden Chair ${i}\u0007`, authors: { Ann: "All" }, polycount: 1000 + i }]));

describe("subjectWords", () => {
  it("drops leading question words and keeps a few words", () => {
    expect(subjectWords("why a concrete mixer truck keeps turning")).toBe("concrete mixer truck keeps turning");
    expect(subjectWords("How does the heart pump blood around the whole body every day")).toBe("heart pump blood around the whole");
    expect(subjectWords("")).toBe("");
    expect(subjectWords("x".repeat(200)).length).toBeLessThanOrEqual(60);
  });
});

describe("findSubjects", () => {
  it("gives at most 8 cleaned models with previews as data URLs, fetching only from model sources", async () => {
    const fetched: string[] = [];
    const root = await mkdtemp(path.join(tmpdir(), "subj-"));
    const { found } = await findSubjects("wooden chair", { sources: fake(fetched, chairs), root });
    expect(found).toHaveLength(8);
    expect(found[0]!.name).not.toMatch(/\u0007/);
    expect(found.every((f) => f.previewUrl === null || f.previewUrl.startsWith("data:image/png;base64,"))).toBe(true);
    expect(found.some((f) => f.previewUrl !== null)).toBe(true);
    const hosts = new Set(fetched.map((u) => new URL(u).host));
    for (const h of hosts) expect(["api.polyhaven.com", "cdn.polyhaven.com", "api.sketchfab.com", "raw.githubusercontent.com", "api.github.com"]).toContain(h);
  });
});

describe("findSubjects previews", () => {
  it("leaves out a preview over 200 KB", async () => {
    const big: SourceDeps = { getKey: async () => null, fetch: async (url) => url.startsWith("https://api.polyhaven.com/assets") ? Response.json(chairs) : new Response(new Uint8Array(300 * 1024), { headers: { "content-type": "image/png" } }) };
    const root = await mkdtemp(path.join(tmpdir(), "subj-"));
    const { found } = await findSubjects("wooden chair", { sources: big, root });
    expect(found.every((f) => f.previewUrl === null)).toBe(true);
  });
});

describe("pickOffered", () => {
  it("finds an id only among a fresh search's results", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "subj-"));
    const d = { sources: fake([], chairs), root };
    expect((await pickOffered("wooden chair", "polyhaven:chair_3", d))?.name).toMatch(/Wooden Chair 3/);
    expect(await pickOffered("wooden chair", "polyhaven:sofa", d)).toBeNull();
  });
});
