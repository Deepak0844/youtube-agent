import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { proveIdea } from "@/server/db/idea-evidence";
import { addIdea, dismissIdea, dismissUnproven, ideaForFilm, listIdeas, markIdeaFilmed, saveIdeaProof, seriesFromIdea, setChannelType } from "@/server/db/ideas";
import { purgeStaleResearch } from "@/server/db/research";
import { createVideoRow } from "@/server/db/videos";
import { ensureChannel } from "../support/channel-fixture";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
beforeAll(async () => {
  db = await withTestDb();
});
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
});

const actor = { kind: "session", sessionId: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91" } as const;
const idea = (topic: string, o: Partial<{ hook: string; why: string; sources: string[]; score: number }> = {}) => ({ topic, hook: o.hook ?? "", why: o.why ?? "", sources: o.sources ?? [], score: o.score ?? 6 });

describe("addIdea", () => {
  it("stores the idea and audits it without the text", async () => {
    const r = await addIdea(db.pool, actor, idea("How a hash map works", { hook: "Lookup in one step", sources: ["https://example.com/a"] }));
    expect(r.ok).toBe(true);
    const [row] = await listIdeas(db.pool);
    expect(row).toMatchObject({ topic: "How a hash map works", hook: "Lookup in one step", sources: ["https://example.com/a"], score: 6, status: "proposed" });
    const { rows } = await db.ownerPool.query("select detail from audit_log where event = 'idea.added'");
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0].detail)).not.toContain("hash map");
  });
  it("rejects a topic too like an existing idea, even a dismissed one", async () => {
    const a = await addIdea(db.pool, actor, idea("Bloom filter explained"));
    if (!a.ok) throw new Error("setup");
    await dismissIdea(db.pool, actor, a.id);
    const r = await addIdea(db.pool, actor, idea("How does a bloom filter work"));
    expect(r).toMatchObject({ ok: false });
    expect(await listIdeas(db.pool)).toHaveLength(0);
  });
  it("rejects a topic too like an existing video topic", async () => {
    await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: "Binary search in 40 seconds" });
    const r = await addIdea(db.pool, actor, idea("binary search"));
    expect(r).toMatchObject({ ok: false });
  });
});

describe("dismissIdea", () => {
  it("hides a proposed idea and audits; a second dismiss changes nothing", async () => {
    const a = await addIdea(db.pool, actor, idea("How a hash map works"));
    if (!a.ok) throw new Error("setup");
    expect(await dismissIdea(db.pool, actor, a.id)).toEqual({ ok: true });
    expect(await listIdeas(db.pool)).toHaveLength(0);
    expect(await dismissIdea(db.pool, actor, a.id)).toMatchObject({ ok: false });
    const { rows } = await db.ownerPool.query("select 1 from audit_log where event = 'idea.dismissed'");
    expect(rows).toHaveLength(1);
  });
});

describe("listIdeas", () => {
  it("shows highest score first", async () => {
    await addIdea(db.pool, actor, idea("Quick sort in forty seconds", { score: 5 }));
    await addIdea(db.pool, actor, idea("How DNS looks up a name", { score: 9 }));
    expect((await listIdeas(db.pool)).map((i) => i.score)).toEqual([9, 5]);
  });
});

// "Make a film": the idea only fills the New video form in. The form alone starts a film (it spends money).
describe("an idea as a film", () => {
  const add = async () => {
    const r = await addIdea(db.pool, actor, { topic: "How a microwave heats food quickly", hook: "No flame at all", why: "Searched often", sources: ["https://a.example/x"], score: 7 });
    if (!r.ok) throw new Error(r.message);
    return r.id;
  };
  it("fills the form with its topic and notes, and starts nothing", async () => {
    const id = await add();
    expect(await ideaForFilm(db.pool, id)).toEqual({ id, topic: "How a microwave heats food quickly", notes: "Why: Searched often", channelId: null, lang: "en", shape: "ladder", hook: "No flame at all" });
    expect((await db.pool.query("select count(*)::int as n from videos")).rows[0].n).toBe(0);
    for (const bad of ["nonsense", "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e00", undefined]) expect(await ideaForFilm(db.pool, bad)).toBeNull();
  });
  it("is marked as made only once its film exists, and then fills no other form", async () => {
    const id = await add();
    const video = await createVideoRow(db.pool, { format: "short", kind: "mango", language: "en", topic: "t" });
    await markIdeaFilmed(db.pool, id, video.id, actor.sessionId);
    await markIdeaFilmed(db.pool, id, video.id, actor.sessionId);
    expect((await listIdeas(db.pool))[0]).toMatchObject({ status: "drafted", videoId: video.id });
    expect(await ideaForFilm(db.pool, id)).toBeNull();
    expect((await db.pool.query("select count(*)::int as n from audit_log where event = 'idea.filmed'")).rows[0].n).toBe(1);
  });
});

describe("idea proof", () => {
  const parts = { demand: 80, breakout: 90, room: 60, fit: 70 };
  const evidence = [{ n: 1, kind: "video", phrase: "p", url: "https://www.youtube.com/shorts/abc", title: "A video", views: 5000, subs: 100, xMedian: null, ageDays: 3 }] as const;
  const two = async () => {
    const a = await addIdea(db.pool, actor, idea("How a hash map works"));
    const b = await addIdea(db.pool, actor, idea("Why a ship floats on water", { score: 9 }));
    if (!a.ok || !b.ok) throw new Error("setup");
    await saveIdeaProof(db.pool, a.id, { tag: "feed", parts, proofScore: 77, evidence });
    return { a, b };
  };

  it("stores the proof and lists proven ideas above unproven ones", async () => {
    await two();
    const [first, second] = await listIdeas(db.pool);
    expect(first).toMatchObject({ topic: "How a hash map works", tag: "feed", proofScore: 77, parts, proofExpired: false });
    expect(first!.evidence).toEqual([{ n: 1, kind: "video", url: evidence[0].url, title: "A video", views: 5000, subs: 100, ageDays: 3 }]);
    expect(second).toMatchObject({ proofScore: null, evidence: [] });
  });
  it("deletes evidence older than 30 days and marks the idea's proof expired", async () => {
    await two();
    await db.ownerPool.query("update idea_evidence set fetched_at = now() - interval '31 days'");
    expect((await purgeStaleResearch(db.pool)).evidence).toBe(1);
    const row = (await listIdeas(db.pool)).find((i) => i.topic === "How a hash map works")!;
    expect(row).toMatchObject({ proofExpired: true, proofScore: null, parts: null, evidence: [] });
  });
  it("clears only the waiting ideas without proof", async () => {
    await two();
    expect(await dismissUnproven(db.pool, actor)).toBe(1);
    expect((await listIdeas(db.pool)).map((i) => i.topic)).toEqual(["How a hash map works"]);
  });
  it("keeps ideas whose proof only expired", async () => {
    await two();
    await db.ownerPool.query("update idea_evidence set fetched_at = now() - interval '31 days'");
    await purgeStaleResearch(db.pool);
    expect(await dismissUnproven(db.pool, actor)).toBe(1);
    expect((await listIdeas(db.pool)).map((i) => i.topic)).toEqual(["How a hash map works"]);
  });
  it("never lets research overwrite the owner's channel type", async () => {
    await ensureChannel(db.ownerPool, "UCa");
    const { rows } = await db.ownerPool.query("select id from youtube_channels");
    const id = rows[0].id as string;
    expect(await setChannelType(db.pool, id, "Cooking", "auto", null)).toBe(true);
    expect(await setChannelType(db.pool, id, "News", "owner", actor.sessionId)).toBe(true);
    expect(await setChannelType(db.pool, id, "Gaming", "auto", null)).toBe(false);
    expect((await db.ownerPool.query("select channel_type from youtube_channels")).rows[0].channel_type).toBe("News");
  });
});

describe("proof for a typed idea", () => {
  const deps = (videos: number) => ({
    youtube: async () => ({ ok: true as const, videos: Array.from({ length: videos }, (_, i) => ({ videoId: `v${i}`, channelId: "UCx", title: "t", tags: [], publishedAt: new Date(), views: 9000, durationS: 30, subs: 10 })) }),
    web: async () => { throw new Error("not used"); },
    quotaLeft: async () => 10_000,
  });
  it("saves up to four videos with a middle fit, and nothing when none are found", async () => {
    const a = await addIdea(db.pool, actor, idea("How a hash map works"));
    if (!a.ok) throw new Error("setup");
    expect(await proveIdea(db.pool, deps(0), a.id, "How a hash map works", "")).toBe(false);
    expect((await listIdeas(db.pool))[0]!.proofScore).toBeNull();
    expect(await proveIdea(db.pool, deps(6), a.id, "How a hash map works", "")).toBe(true);
    const [row] = await listIdeas(db.pool);
    expect(row).toMatchObject({ tag: "search", parts: { fit: 50 } });
    expect(row!.evidence).toHaveLength(4);
  });
});

describe("idea formats", () => {
  const proof = { tag: "feed" as const, parts: { demand: 1, breakout: 1, room: 1, fit: 1 }, proofScore: 1, evidence: [] };
  const episodes = [{ title: "One", oneLine: "a" }, { title: "Two", oneLine: "" }, { title: "Three", oneLine: "c" }];

  it("stores the format and what it carries", async () => {
    const a = await addIdea(db.pool, actor, idea("What gets wetter as it dries"));
    if (!a.ok) throw new Error("setup");
    await saveIdeaProof(db.pool, a.id, { ...proof, format: "riddle", extra: { answer: "A towel" } });
    expect((await listIdeas(db.pool))[0]).toMatchObject({ format: "riddle", extra: { answer: "A towel" }, seriesId: null });
  });
  it("fills the film form to suit the format, and not at all for a series", async () => {
    await ensureChannel(db.ownerPool, "UCa");
    await db.ownerPool.query("update youtube_channels set channel_type = 'Kids'");
    const add = async (topic: string, p: Parameters<typeof saveIdeaProof>[2]) => {
      const a = await addIdea(db.pool, actor, idea(topic, { hook: "Guess!" }), "UCa");
      if (!a.ok) throw new Error("setup");
      await saveIdeaProof(db.pool, a.id, p);
      return ideaForFilm(db.pool, a.id);
    };
    const riddle = await add("What gets wetter as it dries", { ...proof, format: "riddle", extra: { answer: "A towel" } });
    expect(riddle!.shape).toBe("riddle");
    expect(riddle!.hook).toBeUndefined();
    expect(riddle!.notes).toContain("Hook: Guess!");
    expect(riddle!.notes).toContain("A towel");
    expect(riddle!.notes).toContain("out loud");
    expect(riddle!.notes).not.toContain("comment their guess");
    expect(await add("The brave little snail", { ...proof, format: "story", extra: { theme: "courage" } })).toMatchObject({ shape: "story", theme: "courage" });
    expect(await add("How bridges stay up", { ...proof, format: "series", extra: { episodes } })).toBeNull();
  });
  it("makes one series from a series idea, however often it is pressed", async () => {
    const a = await addIdea(db.pool, actor, idea("How bridges stay up"));
    if (!a.ok) throw new Error("setup");
    await saveIdeaProof(db.pool, a.id, { ...proof, format: "series", extra: { episodes } });
    const [x, y] = await Promise.all([seriesFromIdea(db.pool, actor, a.id), seriesFromIdea(db.pool, actor, a.id)]);
    expect([x.ok, y.ok].sort()).toEqual([false, true]);
    expect((await db.ownerPool.query("select title, parts_planned from series")).rows).toEqual([{ title: "How bridges stay up", parts_planned: 3 }]);
    expect((await listIdeas(db.pool))[0]).toMatchObject({ status: "drafted", seriesId: expect.any(String) });
  });
  it("keeps one series when saving the part list fails and it is pressed again", async () => {
    const a = await addIdea(db.pool, actor, idea("How tunnels stay dry"));
    if (!a.ok) throw new Error("setup");
    await saveIdeaProof(db.pool, a.id, { ...proof, format: "series", extra: { episodes: [{ title: null as unknown as string, oneLine: "x" }] } });
    await expect(seriesFromIdea(db.pool, actor, a.id)).rejects.toThrow();
    expect((await seriesFromIdea(db.pool, actor, a.id)).ok).toBe(false);
    expect((await db.ownerPool.query("select count(*)::int as n from series")).rows[0].n).toBe(1);
  });
});
