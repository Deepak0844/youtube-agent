import { mkdirSync, mkdtempSync, readFileSync, existsSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ANIMI_CREDIT } from "@/server/animi/jobs";
import { animiRenderer } from "@/server/animi/renderer";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import type { ContainerRunner } from "@/server/providers/renderer/container-runner";
import type { RenderRequest } from "@/server/render/render-job";

// The stop-motion drawer answers the same jobs as the other drawers: events from the sound sheet, the picture from the toolkit's
// render, the sound and join as for every film.
const VIDEO = "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e91";
let root: string;
let film: string;
let runs: RenderRequest[];
let ffmpegs: string[][];

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "animi-rend-")));
  film = path.join(root, "videos", VIDEO, "mango");
  mkdirSync(path.join(film, "audio"), { recursive: true });
  mkdirSync(path.join(root, "attempt"));
  writeFileSync(path.join(film, "sound.json"), JSON.stringify({ name: "cooker", dur: 40 }));
  runs = [];
  ffmpegs = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ctx = { attemptDir: "", signal: new AbortController().signal, claim: { stageRunId: "run-1" }, config: { render: { timeoutS: 600, cpus: 2, memoryMb: 3000, pids: 512 } } } as unknown as StageContext;
const ctxNow = (): StageContext => ({ ...ctx, attemptDir: path.join(root, "attempt") }) as StageContext;
const runner = (act: (req: RenderRequest) => void, tail: string[] = []): ContainerRunner => ({
  async run(_c, req) {
    runs.push(req);
    act(req);
    return { r: { code: 0, signal: null, timedOut: false, truncated: false, aborted: false }, tail } as never;
  },
  info: async () => ({}) as never, list: async () => [], remove: async () => undefined,
});
const empty = (r: RenderRequest) => mkdirSync(path.join(r.outDir, "film"), { recursive: true });
const drawer = (act: (req: RenderRequest) => void = empty, tail?: string[], shown = "") =>
  animiRenderer({ root, runner: runner(act, tail), ffmpeg: async (a) => (ffmpegs.push(a), shown), finish: async () => ({ finalPath: "final.mp4", mixPath: "mix.wav" }) });
const req = (job: unknown) => ({ videoId: VIDEO, size: "1080x1920", job }) as never;

describe("animiRenderer", () => {
  it("events: the length from the sound sheet, where each voice starts, and the subtitles as cues", async () => {
    writeFileSync(path.join(film, "audio", "lines.json"), JSON.stringify({ n01: 0.4, n02: 6.5 }));
    writeFileSync(path.join(film, "audio", "subs.json"), JSON.stringify([{ t0: 0.35, t1: 2, text: "Hi" }]));
    const r = await drawer().run(ctxNow(), req({ kind: "events" }));
    expect(runs.map((x) => (x as { animi?: { tool?: string } }).animi?.tool)).toEqual(["voice"]); // the voice is put in place again from the sheet as it is now
    expect(r.files).toEqual(["events.json"]);
    expect(JSON.parse(readFileSync(path.join(film, "events.json"), "utf8"))).toEqual({ dur: 40, ev: [], lines: { n01: 0.4, n02: 6.5 } });
    expect(JSON.parse(readFileSync(path.join(film, "cues.json"), "utf8"))).toEqual([{ t0: 0.35, t1: 2, text: "Hi" }]);
  });
  it("events: asks for the start seconds when the toolkit has not worked them out", async () => {
    await expect(drawer().run(ctxNow(), req({ kind: "events" }))).rejects.toThrow(KnownFailure);
  });
  it("events: refuses a sheet with no name or length", async () => {
    writeFileSync(path.join(film, "sound.json"), "{}");
    await expect(drawer().run(ctxNow(), req({ kind: "events" }))).rejects.toThrow(/animi tool init/);
  });
  it("video: runs the toolkit's render and keeps its film as the silent picture", async () => {
    // the toolkit's render makes the picture; the credit tool makes the credited copy of it
    const act = (r: RenderRequest) => {
      mkdirSync(path.join(r.outDir, "film", "out"), { recursive: true });
      const credit = (r as { animi?: { tool?: string } }).animi?.tool === "credit";
      writeFileSync(path.join(r.outDir, "film", "out", credit ? "credited.mp4" : "cooker.mp4"), credit ? "credited" : "mp4");
    };
    const r = await drawer(act, ["film.py: done"]).run(ctxNow(), req({ kind: "video", fps: 24, workers: 3 }));
    expect(runs.map((x) => (x as { animi?: { tool?: string } }).animi?.tool)).toEqual(["render", "credit"]);
    expect(runs[1]).toMatchObject({ animi: { tool: "credit", text: ANIMI_CREDIT } });
    expect(readFileSync(path.join(film, "video.mp4"), "utf8")).toBe("credited"); // the credited copy is the picture the sound is joined to
    expect(r).toMatchObject({ files: ["video.mp4"], code: 0, lines: ["film.py: done"] });
  });
  it("video: a draft (pictures missing) is no film, and the AI is told what the toolkit said", async () => {
    await expect(drawer(empty, ["draft: 3 images not generated yet"]).run(ctxNow(), req({ kind: "video", fps: 24, workers: 3 }))).rejects.toThrow(/draft.*3 images not generated/);
    expect(existsSync(path.join(film, "video.mp4"))).toBe(false);
  });
  it("video: an older film is never left standing for a new one", async () => {
    writeFileSync(path.join(film, "video.mp4"), "old");
    await expect(drawer(empty).run(ctxNow(), req({ kind: "video", fps: 24, workers: 3 }))).rejects.toThrow(KnownFailure);
    expect(existsSync(path.join(film, "video.mp4"))).toBe(false);
  });
  it("stills are cut from the finished picture; readcheck is the toolkit's own", async () => {
    const s = await drawer().run(ctxNow(), req({ kind: "stills", times: [14, 2.5] }));
    expect(s.files).toEqual(["stills/t_14.jpg", "stills/t_2.5.jpg"]);
    expect(ffmpegs[0]).toContain(path.join(film, "video.mp4"));
    expect(await drawer().run(ctxNow(), req({ kind: "readcheck" }))).toMatchObject({ code: 0, files: [] });
  });
  it("the sound and join are the ones every film uses", async () => {
    expect(await drawer().finish(ctxNow(), VIDEO, { fps: 24, grain: 0 })).toEqual({ finalPath: "final.mp4", mixPath: "mix.wav" });
  });
  it("video: a picture of another shape than the brief is the AI's to fix, with the size to ask for", async () => {
    const act = (r: RenderRequest) => {
      mkdirSync(path.join(r.outDir, "film", "out"), { recursive: true });
      writeFileSync(path.join(r.outDir, "film", "out", "cooker.mp4"), "mp4");
      writeFileSync(path.join(r.outDir, "film", "out", "credited.mp4"), "c");
    };
    const square = "Stream #0:0: Video: h264 (High), yuv420p, 1080x1080, 24 fps";
    await expect(drawer(act, [], square).run(ctxNow(), req({ kind: "video", fps: 24, workers: 3 }))).rejects.toThrow(/1080x1080 but the brief is 1080x1920.*size portrait \(never square\)/);
    const right = "Stream #0:0: Video: h264 (High), yuv420p, 1080x1920, 24 fps";
    await expect(drawer(act, [], right).run(ctxNow(), req({ kind: "video", fps: 24, workers: 3 }))).resolves.toMatchObject({ files: ["video.mp4"] });
  });
});
