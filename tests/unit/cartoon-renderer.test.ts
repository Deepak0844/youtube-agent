import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { RendererUnavailable } from "@/server/mango/blender-renderer";
import { cartoonRenderer } from "@/server/mango/cartoon-renderer";
import type { MangoJob, MangoRequest } from "@/server/mango/jobs";
import type { Helper, HelperHealth } from "@/server/mango/renderer";
import type { ContainerRunner } from "@/server/providers/renderer/container-runner";

// The app's side of a browser cartoon film. A stand-in helper plays the computer with the graphics chip: the film is
// AI-written code, so what comes back from it is checked, and it is never drawn anywhere else.

const ID = "01890f3e-1111-7222-8333-123456789abc";
const text = (o: Record<string, unknown> = {}) => ({ t: 1, t1: 6, type: "text", id: "tap", text: "Tap", style: "label", ...o });
const EVENTS = { dur: 10, ev: [{ t: 0.4, type: "line", id: "n01" }, text(), { t: 2, type: "pop", gain: 0.5 }] };
let root: string;
let film: string;
let asked: MangoJob[];
let containerRuns: number;
let compared: number;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "cr-")));
  film = path.join(root, "videos", ID, "mango");
  mkdirSync(path.join(film, "voice"), { recursive: true });
  writeFileSync(path.join(film, "film.js"), "export const DUR = 10;");
  writeFileSync(path.join(film, "lines.json"), JSON.stringify([{ id: "n01", text: "Water comes in." }]));
  writeFileSync(path.join(film, "voice", "dur.json"), JSON.stringify({ n01: 2 }));
  writeFileSync(path.join(film, "voice", "words.json"), JSON.stringify({ n01: [{ word: "Water", startS: 0, endS: 0.5 }, { word: "comes", startS: 0.5, endS: 1 }, { word: "in.", startS: 1, endS: 1.5 }] }));
  asked = [];
  containerRuns = 0;
  compared = 0;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

interface Fake {
  health?: (jobsSoFar: number) => Partial<HelperHealth> | "silent";
  events?: unknown;
  stillMs?: number;
  breakAt?: MangoJob["kind"];
  failAt?: { kind: MangoJob["kind"]; line: string; after?: string[] };
  /** The clean (cover) stills job fails. */
  failClean?: boolean;
}
function helper(f: Fake = {}): Helper {
  return {
    async health() {
      const h = f.health?.(asked.length) ?? {};
      if (h === "silent") throw new Error("no answer");
      return { gpu: "gpu", renderer: "x", missing: [], ...h };
    },
    async run(req, on) {
      const job = (req as MangoRequest).job;
      asked.push(job);
      if (f.breakAt === job.kind) throw new Error("stream broke");
      if (f.failClean && job.kind === "stills" && job.clean) {
        on({ t: "line", s: "the WebGL context (x) was lost by t = 1 s" });
        return { code: 1, timedOut: false };
      }
      if (f.failAt?.kind === job.kind) {
        for (const s of [f.failAt.line, ...(f.failAt.after ?? [])]) on({ t: "line", s });
        return { code: 1, timedOut: false };
      }
      if (job.kind === "events") writeFileSync(path.join(film, "events.json"), JSON.stringify(f.events ?? EVENTS));
      if (job.kind === "stills") {
        rmSync(path.join(film, "stills"), { recursive: true, force: true });
        mkdirSync(path.join(film, "stills"), { recursive: true });
        for (const t of job.times) {
          writeFileSync(path.join(film, "stills", `t_${t}.jpg`), "j");
          on({ t: "line", s: `${film}/stills/t_${t}.jpg ${f.stillMs ?? 300}ms` });
        }
      }
      if (job.kind === "video") writeFileSync(path.join(film, "video.mp4"), "v");
      return { code: 0, timedOut: false };
    },
  };
}
const ctx = () => ({ attemptDir: root, signal: new AbortController().signal, claim: { stageRunId: "r" }, log: () => undefined, progress: () => undefined }) as unknown as StageContext;
const runner = { run: async () => { containerRuns++; throw new Error("the container must not draw"); } } as unknown as ContainerRunner;
const make = (h: Helper | null, db = "inf") => cartoonRenderer({ root, helper: h, runner, ffmpeg: async () => { compared++; return `PSNR r:40 average:${db} min:40`; } });
const req = (job: Record<string, unknown>, size = "1080x1920") => ({ videoId: ID, size, job }) as MangoRequest;
const video = req({ kind: "video", fps: 24, workers: 3 });
const kinds = () => asked.map((j) => j.kind);

describe("a computer that cannot draw it", () => {
  it.each([
    ["no helper", null],
    ["a helper that does not answer", helper({ health: () => "silent" })],
    ["no graphics chip", helper({ health: () => ({ gpu: "cpu" }) })],
    ["a missing tool", helper({ health: () => ({ missing: ["ffmpeg"] }) })],
  ])("with %s: says so, asks for no job and never tries the processor", async (_, h) => {
    const r = make(h);
    expect(await r.ready()).toContain("graphics chip");
    await expect(r.run(ctx(), req({ kind: "events" }))).rejects.toBeInstanceOf(RendererUnavailable);
    await expect(r.where()).rejects.toBeInstanceOf(RendererUnavailable);
    expect(asked).toEqual([]);
    expect(containerRuns).toBe(0);
  });

  it("losing the chip between two jobs is not the film's fault", async () => {
    const h = helper({ health: (jobs) => (jobs ? { gpu: "cpu" } : {}) });
    await expect(make(h).run(ctx(), video)).rejects.toBeInstanceOf(RendererUnavailable);
    expect(kinds()).toEqual(["events"]);
    expect(containerRuns).toBe(0);
  });

  it.each(["events", "stills", "video"] as const)("a helper that stops during %s is not the film's fault", async (kind) => {
    await expect(make(helper({ breakAt: kind })).run(ctx(), video)).rejects.toBeInstanceOf(RendererUnavailable);
    expect(containerRuns).toBe(0);
  });

  it("a lost graphics context is not the film's fault either", async () => {
    const h = helper({ failAt: { kind: "video", line: "the WebGL context (webgl2) was lost by t = 3 s" } });
    await expect(make(h).run(ctx(), video)).rejects.toBeInstanceOf(RendererUnavailable);
  });

  it("is seen even when more is printed after it, and says the film may be too heavy", async () => {
    const h = helper({ failAt: { kind: "video", line: "the WebGL context (webgl2) was lost by t = 3 s", after: ["a", "b", "c", "d"] } });
    const failed = await make(h).run(ctx(), video).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(RendererUnavailable);
    expect((failed as Error).message).toContain("too heavy");
  });

  it("an error in the film itself is the film's: it can be fixed", async () => {
    const h = helper({ failAt: { kind: "events", line: "[pageerror] There is no object \"ufo\"." } });
    const failed = await make(h).run(ctx(), video).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(KnownFailure);
    expect(failed).not.toBeInstanceOf(RendererUnavailable);
    expect((failed as Error).message).toContain("ufo");
  });
});

describe("what a job leaves in the film folder", () => {
  it("writes the page and the world afresh, over anything there", async () => {
    mkdirSync(path.join(film, "world3d"), { recursive: true });
    writeFileSync(path.join(film, "index.html"), "<script>mine</script>");
    writeFileSync(path.join(film, "world3d", "x.js"), "mine");
    await make(helper()).run(ctx(), req({ kind: "events" }));
    expect(readFileSync(path.join(film, "index.html"), "utf8")).toBe(readFileSync("engine-kit/mango-world/film.html", "utf8"));
    expect(existsSync(path.join(film, "world3d", "x.js"))).toBe(false);
    for (const f of ["kit/page.js", "places/street.glb", "catalog.json", "models/auto.glb"]) expect(existsSync(path.join(film, "world3d", f)), f).toBe(true);
    expect(readFileSync(path.join(film, "film.js"), "utf8")).toBe("export const DUR = 10;");
  });

  it("lists the owner's kept objects with ours, from the film's own copy; ours wins on a name", async () => {
    mkdirSync(path.join(film, "kept3d"));
    writeFileSync(path.join(film, "kept3d", "crane.glb"), "model");
    const kept = (name: string) => ({ group: "mine", file: `../mine/${name}.glb`, size: [1, 1, 1] });
    writeFileSync(path.join(film, "kept3d", "catalog.json"), JSON.stringify({ crane: kept("crane"), auto: kept("auto") }));
    await make(helper()).run(ctx(), req({ kind: "events" }));
    const catalog = JSON.parse(readFileSync(path.join(film, "world3d", "catalog.json"), "utf8")) as { objects: Record<string, { file: string }>; people: object };
    expect(catalog.objects.crane!.file).toBe("../mine/crane.glb");
    expect(catalog.objects.auto!.file).toBe("auto.glb");
    expect(catalog.people).toBeDefined();
    expect(readFileSync(path.join(film, "world3d", "mine", "crane.glb"), "utf8")).toBe("model");
  });

  it("saves only the sounds, line starts and label words, and makes the word captions and subtitles", async () => {
    writeFileSync(path.join(film, "words3d.json"), "old");
    const r = await make(helper()).run(ctx(), req({ kind: "events" }));
    expect(r).toMatchObject({ where: "gpu", files: ["events.json"], code: 0 });
    expect(JSON.parse(readFileSync(path.join(film, "events.json"), "utf8"))).toEqual({ dur: 10, ev: [{ t: 2, type: "pop", gain: 0.5 }], lines: { n01: 0.4 }, texts: [{ id: "tap", text: "Tap" }] });
    expect((JSON.parse(readFileSync(path.join(film, "words3d.json"), "utf8")) as { id: string }[])[0]!.id).toBe("w-0001");
    expect(JSON.parse(readFileSync(path.join(film, "cues.json"), "utf8"))).toEqual([{ t0: 0.4, t1: 2.4, text: "Water comes in." }]);
  });

  it("names film.js when the voice lines do not match", async () => {
    const h = helper({ events: { dur: 10, ev: [{ t: 0.4, type: "line", id: "n09" }] } });
    await expect(make(h).run(ctx(), req({ kind: "events" }))).rejects.toThrow(/film\.js's LINES names "n09"/);
  });

  it.each([
    ["too big", { dur: 10, ev: [], pad: "x".repeat(600 * 1024) }],
    ["too long a film", { dur: 500, ev: [] }],
    ["too many events", { dur: 10, ev: Array.from({ length: 2001 }, () => ({ t: 1, type: "pop" })) }],
    ["a text with no time", { dur: 10, ev: [{ type: "text", id: "a", text: "A", style: "label", t1: 3 }] }],
    ["not a list", { dur: 10, ev: "no" }],
    ["a bad line id", { dur: 10, ev: [{ t: 1, type: "line", id: "../x" }] }],
  ])("refuses a description that is %s", async (_, events) => {
    await expect(make(helper({ events })).run(ctx(), req({ kind: "events" }))).rejects.toBeInstanceOf(KnownFailure);
  });
});

describe("reading time", () => {
  it("answers from the film's texts without drawing, and names a label that is too short", async () => {
    const h = helper({ events: { dur: 10, ev: [{ t: 0.4, type: "line", id: "n01" }, text({ t1: 1.5 })] } });
    const r = await make(h).run(ctx(), req({ kind: "readcheck" }));
    expect(r.code).toBe(1);
    expect(r.lines[0]).toMatch(/^BAD tap /);
    expect(kinds()).toEqual(["events"]);
    expect((await make(helper()).run(ctx(), req({ kind: "readcheck" }))).code).toBe(0);
  });
});

describe("pictures and the video", () => {
  it("gives the stills asked for", async () => {
    const r = await make(helper()).run(ctx(), req({ kind: "stills", times: [1, 2] }));
    expect(r.files).toEqual(["stills/t_1.jpg", "stills/t_2.jpg"]);
  });

  it("draws the same three frames in two orders before the video", async () => {
    const r = await make(helper()).run(ctx(), video);
    expect(r.files).toEqual(["video.mp4"]);
    expect(kinds()).toEqual(["events", "stills", "stills", "video", "stills"]);
    const [a, b] = asked.filter((j) => j.kind === "stills").map((j) => (j as { times: number[] }).times);
    expect(a).toEqual([1, 5, 9]);
    expect(b).toEqual([9, 5, 1]);
    expect(compared).toBe(3);
  });

  it("saves pictures without captions for the Reel cover after the video", async () => {
    const r = await make(helper()).run(ctx(), video);
    expect(r.files).toEqual(["video.mp4"]);
    const last = asked.at(-1) as { kind: string; times: number[]; clean?: boolean };
    expect(last).toEqual({ kind: "stills", times: [0.83, 2.5, 4.17, 5.83, 7.5, 9.17], clean: true });
    expect(readdirSync(path.join(film, "cover-stills")).sort()).toEqual(last.times.map((t) => `t_${t}.jpg`).sort());
  });

  it("finishes the film when the cover pictures cannot be made", async () => {
    const said: string[] = [];
    const r = await make(helper({ failClean: true })).run({ ...ctx(), log: (l: string) => said.push(l) } as unknown as StageContext, video);
    expect(r.files).toEqual(["video.mp4"]);
    expect(existsSync(path.join(film, "cover-stills"))).toBe(false);
    expect(said.join("\n")).toMatch(/Cover pictures not made/);
  });

  it("clears the cover pictures of an earlier drawing", async () => {
    mkdirSync(path.join(film, "cover-stills"), { recursive: true });
    writeFileSync(path.join(film, "cover-stills", "t_99.jpg"), "old");
    await make(helper()).run(ctx(), video);
    expect(existsSync(path.join(film, "cover-stills", "t_99.jpg"))).toBe(false);
  });

  it("fails the video when a frame comes out differently, and takes a very close one as the same", async () => {
    await expect(make(helper(), "31.2").run(ctx(), video)).rejects.toThrow(/update\(t\) must not depend on earlier frames.*build.*clock/);
    expect(kinds()).not.toContain("video");
    asked = [];
    await expect(make(helper(), "61.0").run(ctx(), video)).resolves.toMatchObject({ files: ["video.mp4"] });
  });

  it("refuses a film that would take too long to draw, before drawing it", async () => {
    // 240 frames at 22 s each, three drawn at a time and counted as two: 44 minutes
    await expect(make(helper({ stillMs: 22_000 })).run(ctx(), video)).rejects.toThrow("about 44 minutes to draw. Simplify the scene.");
    expect(kinds()).not.toContain("video");
  });

  it("counts the parallel drawing: a film that fits with three workers is not refused", async () => {
    await expect(make(helper({ stillMs: 11_000 })).run(ctx(), video)).resolves.toMatchObject({ files: ["video.mp4"] });
    asked = [];
    await expect(make(helper({ stillMs: 11_000 })).run(ctx(), req({ kind: "video", fps: 24, workers: 1 }))).rejects.toThrow("about 44 minutes");
  });

  it("is tall only", async () => {
    await expect(make(helper()).run(ctx(), req({ kind: "events" }, "1920x1080"))).rejects.toThrow("tall");
    expect(asked).toEqual([]);
  });
});
