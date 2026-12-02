import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import type { BlenderRequest } from "@/server/mango/blender-jobs";
import { blenderRenderer, RendererUnavailable } from "@/server/mango/blender-renderer";
import { readProblems } from "@/server/mango/read-time";
import type { Helper } from "@/server/mango/renderer";
import type { ContainerRunner } from "@/server/providers/renderer/container-runner";

// The app's side of a 3D film: today's four jobs turned into the helper's Blender jobs. A stand-in helper plays the Mac.

const ID = "01890f3e-1111-7222-8333-123456789abc";
const META = { dur: 12.5, texts: [{ id: "a", text: "Heat moves in", style: "caption", t0: 0, t1: 5 }] };
let root: string;
let film: string;
let asked: BlenderRequest["job"][];
let progress: number[];
let containerRuns: number;
let clock: number;
beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "br-")));
  film = path.join(root, "videos", ID, "mango");
  mkdirSync(film, { recursive: true });
  asked = [];
  progress = [];
  containerRuns = 0;
  clock = 0;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

interface Fake {
  ok?: boolean;
  texts?: unknown;
  different?: boolean;
  frameSeconds?: number;
  dropAt?: number;
  end?: (job: BlenderRequest["job"]) => { code: number | null; timedOut: boolean; error?: string } | null;
  already?: number;
}
const sizes: string[] = [];
function helper(f: Fake = {}): Helper {
  return {
    async health() {
      return { gpu: "gpu", renderer: "x", missing: [], blender: { ok: f.ok ?? true, version: "5.3.0", reason: f.ok === false ? "the sandbox self-test failed" : "" } };
    },
    async run(req, on) {
      const job = (req as BlenderRequest).job;
      sizes.push((req as BlenderRequest).size);
      asked.push(job);
      const said = (s: string) => on({ t: "line", s });
      const forced = f.end?.(job);
      if (forced) return forced;
      if (job.kind === "b_meta") {
        writeFileSync(path.join(film, "events.json"), JSON.stringify({ dur: META.dur, ev: [] }));
        writeFileSync(path.join(film, "texts3d.json"), JSON.stringify(f.texts ?? META.texts));
      }
      if (job.kind === "b_stills") {
        mkdirSync(path.join(film, "stills"), { recursive: true });
        for (const t of job.times) writeFileSync(path.join(film, "stills", `t_${t}.jpg`), "j");
      }
      if (job.kind === "b_same") for (const t of job.times) said(f.different ? `BAD t=${t} 30.1` : `SAME t=${t} inf`);
      if (job.kind === "b_frames") {
        if (f.dropAt === job.from) throw new Error("stream broke");
        const already = f.already ?? 0;
        said(`frames ${job.from}-${job.to}: ${already} already drawn`);
        for (let n = job.from + already; n <= job.to; n++) said(`@@ frame ${n} 1.0s`);
        clock += (job.to - job.from + 1 - already) * (f.frameSeconds ?? 1) * 1000;
      }
      if (job.kind === "b_encode") writeFileSync(path.join(film, "video.mp4"), "v");
      return { code: 0, timedOut: false };
    },
  };
}
const ctx = () => ({ attemptDir: root, signal: new AbortController().signal, claim: { stageRunId: "r" }, log: () => undefined, progress: (p: number) => progress.push(p) }) as unknown as StageContext;
const runner = { run: async () => { containerRuns++; throw new Error("the container must not draw"); } } as unknown as ContainerRunner;
const make = (h: Helper | null, now: () => number = () => clock) => blenderRenderer({ root, helper: h, runner, now });
const req = (job: Record<string, unknown>, size = "1080x1920") => ({ videoId: ID, size, job }) as never;
const video = { kind: "video", fps: 24, workers: 3 };
const kinds = () => asked.map((j) => j.kind);

describe("today's four jobs on a 3D film", () => {
  it("events asks the film what it is", async () => {
    expect(await make(helper()).run(ctx(), req({ kind: "events" }))).toMatchObject({ code: 0, files: ["events.json"], where: "gpu" });
    expect(kinds()).toEqual(["b_meta"]);
  });
  it("stills are drawn under the names the tools expect", async () => {
    expect((await make(helper()).run(ctx(), req({ kind: "stills", times: [0, 2.5] }))).files).toEqual(["stills/t_0.jpg", "stills/t_2.5.jpg"]);
    expect(kinds()).toEqual(["b_meta", "b_stills"]);
  });
  it("readcheck judges the film's TEXTS", async () => {
    expect(await make(helper()).run(ctx(), req({ kind: "readcheck" }))).toMatchObject({ code: 0, lines: [] });
    const bad = await make(helper({ texts: [{ ...META.texts[0], t1: 1 }] })).run(ctx(), req({ kind: "readcheck" }));
    expect(bad.code).toBe(1);
    expect(bad.lines[0]).toMatch(/^BAD a /);
  });
  it("says when the film will be ready, in IST, from this render's own frame times", async () => {
    const notes: string[] = [];
    let clock = Date.parse("2026-12-01T15:00:00Z"); // 8:30 PM IST
    const c = { ...(ctx() as object), progress: (_p: number, note?: string) => (note && notes.push(note), undefined) } as unknown as StageContext;
    await make(helper(), () => (clock += 2000)).run(c, req(video));
    expect(notes.length).toBeGreaterThan(0);
    expect(notes[0]).toMatch(/^ready around \d{1,2}:\d{2} [AP]M IST$/);
  });

  it("video checks first, draws in batches of 120, then joins them", async () => {
    const r = await make(helper()).run(ctx(), req(video));
    expect(r.files).toEqual(["video.mp4"]);
    expect(asked).toEqual([
      { kind: "b_meta" }, { kind: "b_same", times: [1.25, 6.25, 11.25] },
      { kind: "b_frames", from: 1, to: 120, total: 300 }, { kind: "b_frames", from: 121, to: 240, total: 300 }, { kind: "b_frames", from: 241, to: 300, total: 300 },
      { kind: "b_encode", total: 300 },
    ]);
    expect(progress.at(-1)).toBe(100);
    expect([...progress]).toEqual([...progress].sort((a, b) => a - b));
    expect(containerRuns).toBe(0);
  });
  it("counts frames already drawn as done", async () => {
    await make(helper({ already: 100 })).run(ctx(), req(video));
    expect(progress[0]).toBeGreaterThan(30);
  });
  it("draws no frame when a text is too short to read, or a frame comes out differently", async () => {
    await expect(make(helper({ texts: [{ ...META.texts[0], t1: 1 }] })).run(ctx(), req(video))).rejects.toThrow(/reading time.*BAD a/s);
    expect(kinds()).toEqual(["b_meta"]);
    asked = [];
    await expect(make(helper({ different: true })).run(ctx(), req(video))).rejects.toThrow(/^The same frame came out differently: update\(t\) must not depend on earlier frames\./);
    expect(kinds()).toEqual(["b_meta", "b_same"]);
  });
  it("stops after a first batch that predicts more than 3 hours", async () => {
    await expect(make(helper({ frameSeconds: 40 })).run(ctx(), req(video))).rejects.toThrow(/about 3\.3 hours/);
    expect(kinds().filter((k) => k === "b_frames")).toHaveLength(1);
    expect(kinds()).not.toContain("b_encode");
  });
  it("refuses another frame rate or shape", async () => {
    await expect(make(helper()).run(ctx(), req({ ...video, fps: 30 }))).rejects.toThrow(KnownFailure);
    await expect(make(helper()).run(ctx(), req({ kind: "events" }, "1920x1080"))).rejects.toThrow(/tall/);
    expect(asked).toEqual([]);
  });
  it("draws a 720p film at 720p: every job to the helper says so", async () => {
    sizes.length = 0;
    await make(helper()).run(ctx(), req(video, "720x1280"));
    expect(new Set(sizes)).toEqual(new Set(["720x1280"]));
  });
});

describe("when the Mac cannot draw", () => {
  const unavailable = async (h: Helper | null, why: RegExp) => {
    const p = make(h).run(ctx(), req(video));
    await expect(p).rejects.toThrow(why);
    await expect(p).rejects.toBeInstanceOf(RendererUnavailable);
    expect(containerRuns).toBe(0);
  };
  it("says so, and never uses the container", async () => {
    await unavailable(null, /3D films need the Mac render helper with Blender: the render helper is not set up/);
    await unavailable(helper({ ok: false }), /the sandbox self-test failed/);
    await unavailable({ ...helper(), health: async () => { throw new Error("x"); } }, /does not answer/);
    await unavailable(helper({ end: () => ({ code: null, timedOut: false, error: "3D is not available: the sandbox self-test is still running." }) }), /still running/);
    expect(await make(helper({ ok: false })).ready()).toMatch(/self-test failed/);
    expect(await make(helper()).ready()).toBeNull();
  });
  it("a helper that stops in the middle is not the film's fault: the next try asks every batch again", async () => {
    await unavailable(helper({ dropAt: 121 }), /The render helper stopped\. Press retry\./);
    asked = [];
    await make(helper({ already: 0 })).run(ctx(), req(video));
    expect(kinds().filter((k) => k === "b_frames")).toHaveLength(3);
  });
  it("a film that breaks Blender or its limits is the film's fault, with the reason", async () => {
    const breaks = (end: { code: number | null; timedOut: boolean; error?: string }) => make(helper({ end: (j) => (j.kind === "b_meta" ? end : null) })).run(ctx(), req(video));
    for (const [end, why] of [
      [{ code: null, timedOut: true }, /took too long/],
      [{ code: 1, timedOut: false, error: "Blender used too much memory and was stopped. Make the scene lighter." }, /too much memory/],
      [{ code: 1, timedOut: false }, /Blender could not draw the film/],
    ] as const) {
      const p = breaks(end);
      await expect(p).rejects.toThrow(why);
      await expect(p).rejects.not.toBeInstanceOf(RendererUnavailable);
    }
  });
  it("a full disk is not the film's fault either", async () => {
    await unavailable(helper({ end: (j) => (j.kind === "b_frames" ? { code: 1, timedOut: false, error: "Not enough free disk space: this film needs about 10 GB free." } : null) }), /free disk/);
  });
});

describe("cleaning", () => {
  it("asks the helper to remove the frames, and never fails the film", async () => {
    await make(helper()).clean(ctx(), ID);
    expect(kinds()).toEqual(["b_clean"]);
    await expect(make(null).clean(ctx(), ID)).resolves.toBeUndefined();
  });
});

describe("reading time", () => {
  const at = (t1: number, text = "x".repeat(30)) => readProblems([{ id: "a", text, style: "caption", t0: 0, t1 }], 10);
  it("is the same rule as today", () => {
    expect(at(3.49)).toEqual([expect.stringMatching(/^BAD a .*need 3\.50s/)]);
    expect(at(3.5)).toEqual([]);
    expect(at(1.63, "hi")).toHaveLength(1); // 1.5 s of pad, plus the reading itself
    expect(at(1.64, "hi")).toEqual([]);
    expect(at(3.4, "汉".repeat(9))).toHaveLength(1); // 9 / 4.5 + 1.5 = 3.5
  });
  it("counts neither spaces nor line breaks", () => {
    expect(at(3.5, `${"x".repeat(15)} \n ${"x".repeat(15)}`)).toEqual([]);
  });
});
