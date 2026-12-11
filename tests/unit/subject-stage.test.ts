import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StageContext } from "@/server/core/stage-handler";
import type { Box, BoxResult } from "@/server/box/plan";
import type { Subject } from "@/server/models/subject";
import type { SourceDeps } from "@/server/models/sources";
import { subjectAttempt } from "@/worker/stages/subject";

// Another film preparing the same model at the same moment: its slim lands in the shared store right after this one's.
let otherFilmPuts = false;
vi.mock("@/server/models/cache", async (orig) => {
  const real = await orig<typeof import("@/server/models/cache")>();
  return {
    ...real,
    modelCache: (r: string) => {
      const c = real.modelCache(r);
      return { ...c, put: async (...a: Parameters<typeof c.put>) => { const f = await c.put(...a); if (otherFilmPuts) await writeFile(f, "OTHER FILM"); return f; } };
    },
  };
});

const ID = "01890000-0000-7000-8000-000000000003";
const RUN = "01890000-0000-7000-8000-0000000000aa";
const SUIT = "nasa:advanced-crew-escape-suit";

function glb(): Buffer {
  const json = { asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0, 1] }], nodes: [{ name: "Body", mesh: 0 }, { name: "Helmet", mesh: 1 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }, { primitives: [{ attributes: { POSITION: 1 } }] }],
    accessors: [{ count: 30, min: [0, 0, 0], max: [1, 2, 1] }, { count: 3, min: [0, 2, 0], max: [0.5, 2.4, 0.5] }] };
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + text.length, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, text]);
}

let root = "", stored: Subject | null = null, started = 0, stopped = 0, result: BoxResult = { code: 0, output: "", timedOut: false };
const box: Box = {
  start: async () => { started++; }, stop: async () => { stopped++; }, sweep: async () => {}, hosts: async () => [], pause: async () => {},
  run: async (_id, command) => {
    if (result.code === 0) await writeFile(path.join(root, "videos", ID, "box", /cd \/box\/(\S+)/.exec(command)![1]!, "out.glb"), glb());
    return result;
  },
};
const sources: SourceDeps = { getKey: async () => null, fetch: async (url) => (url.startsWith("https://raw.githubusercontent.com/") ? new Response(new Uint8Array(glb())) : url.startsWith("https://api.polyhaven.com") ? Response.json({}) : new Response("no", { status: 404 })) };
const ctx = { stage: { videoId: ID }, claim: { stageRunId: RUN, fence: 1, workerId: "w" }, signal: new AbortController().signal, attemptDir: "", log: () => {} } as unknown as StageContext;
const attempt = () => subjectAttempt({
  root, box, sources,
  subjects: { load: async () => stored, save: async (_id, s) => { stored = s; } },
  drawPieces: async (_ctx, dir) => {
    await mkdir(path.join(dir, "stills"), { recursive: true });
    const out = [];
    for (const t of ["0", "1", "2"]) { const f = path.join(dir, "stills", `t_${t}.jpg`); await writeFile(f, `jpg${t}`); out.push(f); }
    return out;
  },
});

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "subjstage-")));
  stored = { status: "trying", id: SUIT, words: "Advanced Crew Escape Suit", stageRunId: RUN };
  started = 0; stopped = 0; otherFilmPuts = false;
  result = { code: 0, output: "", timedOut: false };
});

describe("subject stage", () => {
  it("prepares the model: pieces, three pictures, ready", async () => {
    await attempt()(ctx);
    expect(stored?.status).toBe("ready");
    const m = (stored as Extract<Subject, { status: "ready" }>).model;
    expect(m.id).toBe(SUIT);
    expect(m.licence).toBe("public domain");
    expect(m.pieces.map((p) => p.n)).toEqual([1, 2]);
    expect(m.pictures).toEqual([`videos/${ID}/subject/front.jpg`, `videos/${ID}/subject/side.jpg`, `videos/${ID}/subject/back.jpg`]);
    expect(await readFile(path.join(root, m.pictures[1]!), "utf8")).toBe("jpg1");
    expect(started).toBe(1);
    expect(stopped).toBe(1);
  });
  it("a box that stops saves the reason as failed", async () => {
    result = { code: null, output: "killed", timedOut: false, killed: "disk" } as BoxResult;
    await expect(attempt()(ctx)).rejects.toThrow(/could not be slimmed/);
    expect(stored).toMatchObject({ status: "failed", id: SUIT });
    expect((stored as { message: string }).message).toMatch(/could not be slimmed/);
    expect(stopped).toBe(1);
  });
  it("keeps the film's own copy of the slimmed model, so another film's pick cannot change it", async () => {
    await attempt()(ctx);
    const own = await readFile(path.join(root, "videos", ID, "subject", "model.glb"));
    expect(own.length).toBeGreaterThan(0);
  });
  it("two films preparing the same model at once: each keeps and shows its own slim, never the other's", async () => {
    otherFilmPuts = true;
    await attempt()(ctx);
    const own = await readFile(path.join(root, "videos", ID, "subject", "model.glb"));
    expect(own.equals(glb())).toBe(true);
    expect((await readFile(path.join(root, "videos", ID, "subject", "page", "subject.glb"))).equals(glb())).toBe(true);
  });
  it("any other error still settles the pick as failed, so the film is never stuck at 'preparing'", async () => {
    const boom = new Error("socket hang up");
    const failing = subjectAttempt({ root, box, sources, subjects: { load: async () => stored, save: async (_id, s) => { stored = s; } }, drawPieces: async () => { throw boom; } });
    await expect(failing(ctx)).rejects.toBe(boom);
    expect(stored).toEqual({ status: "failed", id: SUIT, message: "Preparing that model stopped. Try again or pick another." });
  });
  it("does nothing for a pick that is no longer being prepared", async () => {
    stored = { status: "code", reason: "" };
    await expect(attempt()(ctx)).rejects.toThrow(/no longer being prepared/);
    expect(started).toBe(0);
  });
});
