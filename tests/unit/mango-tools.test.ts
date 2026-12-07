import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KnownFailure } from "@/server/core/paid-call";
import { RendererUnavailable } from "@/server/mango/blender-renderer";
import type { StageContext } from "@/server/core/stage-handler";
import type { McpContent } from "@/server/engine/mcp/protocol";
import { filmTools, ffmpegRunner, MILESTONES, type FilmToolDeps } from "@/server/mango/tools";
import type { MangoRequest } from "@/server/mango/jobs";

// The AI's only hands: each tool copies the film first, does one fixed thing and answers short. The renderer is a fake that
// writes real pictures with ffmpeg.
const ID = "01890f3e-1111-7222-8333-123456789abc";
let root: string;
let work: string;
let film: string;
let asked: MangoRequest[];
let finished: number;
let marks: string[];
beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "mtools-")));
  work = path.join(root, "work");
  film = path.join(root, "videos", ID, "mango");
  mkdirSync(path.join(work, "film"), { recursive: true });
  mkdirSync(film, { recursive: true });
  mkdirSync(path.join(root, "attempt"));
  writeFileSync(path.join(work, "film", "index.html"), "<p>");
  asked = [];
  finished = 0;
  marks = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ctx = () => ({ attemptDir: path.join(root, "attempt"), signal: new AbortController().signal, claim: { stageRunId: "r1" }, log: () => undefined }) as unknown as StageContext;
const pic = (to: string) => execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=1080x1920", "-frames:v", "1", to]);
function tools(over: Partial<FilmToolDeps> = {}, fail?: string) {
  const renderer: FilmToolDeps["renderer"] = {
    async run(_c, req) {
      asked.push(req);
      expect(readFileSync(path.join(film, "index.html"), "utf8")).toBe("<p>"); // synced before drawing
      if (fail) throw new KnownFailure(fail);
      if (req.job.kind === "stills") {
        mkdirSync(path.join(film, "stills"), { recursive: true });
        const files = req.job.times.map((t) => { pic(path.join(film, "stills", `t_${t}.jpg`)); return `stills/t_${t}.jpg`; });
        return { where: "gpu", files, code: 0, lines: [] };
      }
      if (req.job.kind === "events") {
        writeFileSync(path.join(film, "events.json"), JSON.stringify({ dur: 3, ev: [{ t: 0.2, type: "whoosh" }, { t: 1.6, type: "ding" }] }));
        return { where: "gpu", files: ["events.json"], code: 0, lines: [] };
      }
      return { where: "gpu", files: [], code: 1, lines: ["OK  title", "BAD caption need 3.0s got 1.2s", "BAD label never fully visible"] };
    },
    async finish() {
      finished++;
      const finalPath = path.join(root, "attempt", "final.mp4");
      execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=3", "-af", "volume=-6dB", "-c:a", "aac", finalPath]);
      return { finalPath, mixPath: finalPath };
    },
  };
  const list = filmTools({ ctx: ctx(), renderer, videoId: ID, filmDir: film, workDir: work, size: "1080x1920", ffmpeg: ffmpegRunner(ctx()), onMilestone: (m) => marks.push(m), ...over });
  return (name: string, args: unknown = {}) => list.find((t) => t.name === name)!.run(args);
}
const text = (c: McpContent[]) => c.filter((x) => x.type === "text").map((x) => (x as { text: string }).text).join("\n");
const sizeOf = (c: McpContent, file: string) => {
  writeFileSync(file, Buffer.from((c as { data: string }).data, "base64"));
  return execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", file]).toString().trim().replace(/,$/, "");
};

describe("film tools", () => {
  it("still: draws the asked frames and returns them as pictures, 540 wide, in the order asked", async () => {
    const out = await tools()("still", { times: [0, 2.5] });
    expect(asked[0]).toEqual({ videoId: ID, size: "1080x1920", job: { kind: "stills", times: [0, 2.5] } });
    const images = out.filter((x) => x.type === "image");
    expect(images).toHaveLength(2);
    expect(sizeOf(images[0]!, path.join(root, "a.jpg"))).toBe("540,960");
    expect(text(out)).toContain("t=0s, t=2.5s");
  });
  it("still: more than six, a bad time or an extra field is refused before anything runs", async () => {
    const run = tools();
    for (const bad of [{ times: [1, 2, 3, 4, 5, 6, 7] }, { times: [] }, { times: [-1] }, { times: ["1"] }, {}]) await expect(run("still", bad)).rejects.toMatchObject({ toolMessage: true });
    expect(asked).toHaveLength(0);
  });
  it("contact_sheet: one picture of up to 24 frames", async () => {
    const out = await tools()("contact_sheet", { from: 0, to: 5, step: 1 });
    expect((asked[0]!.job as { times: number[] }).times).toEqual([0, 1, 2, 3, 4, 5]);
    expect(out.filter((x) => x.type === "image")).toHaveLength(1);
    expect(sizeOf(out.find((x) => x.type === "image")!, path.join(root, "s.jpg"))).toBe("1620,480"); // 6 per row, 270 wide each: one row here
    await expect(tools()("contact_sheet", { from: 0, to: 50, step: 1 })).rejects.toThrow(/24/);
  });
  it("events and readcheck answer short, failing lines only", async () => {
    expect(text(await tools()("events"))).toBe("length 3 s, 2 events: 0.2 whoosh, 1.6 ding");
    expect(text(await tools()("readcheck"))).toBe("2 texts do not stay long enough:\nBAD caption need 3.0s got 1.2s\nBAD label never fully visible");
  });
  it("sound_check: mixes against a silent picture of the film's length and reports loudness", async () => {
    writeFileSync(path.join(work, "film", "mix.py"), "x");
    const out = text(await tools()("sound_check"));
    expect(finished).toBe(1);
    expect(out).toMatch(/^mix ok: -?\d+(\.\d+)? LUFS, peak -?\d+(\.\d+)? dB, length 3 s$/);
  });
  it("a failing page says what failed in one short message, with the frame times", async () => {
    const e = await tools({}, "The drawing step failed (exit 1). Last lines: [pageerror] x is not defined")("still", { times: [4] }).catch((x: unknown) => x as Error);
    expect(e).toMatchObject({ toolMessage: true });
    expect((e as Error).message).toBe("At t=4s: The drawing step failed (exit 1). Last lines: [pageerror] x is not defined");
  });
  it("a refused film copy reaches the AI as the reason, and nothing is drawn", async () => {
    writeFileSync(path.join(work, "film", "run.sh"), "x");
    await expect(tools()("events")).rejects.toThrow(/run\.sh has a file type/);
    expect(asked).toHaveLength(0);
  });
  it("voice_lines: voices the AI's lines.json and answers with each line's length", async () => {
    const got: string[][] = [];
    const voice = async (lines: Array<{ id: string }>) => { got.push(lines.map((l) => l.id)); return { durations: { n01: 2.5, n02: 3 }, words: {}, warnings: ["n02: check by ear"], spentMicroUsd: 0 }; };
    writeFileSync(path.join(work, "film", "lines.json"), JSON.stringify([{ id: "n01", text: "A." }, { id: "n02", text: "B." }]));
    expect(text(await tools({ voice })("voice_lines"))).toBe("voiced 2 lines (seconds): n01 2.5, n02 3. The film is timed to these lengths (the voice files are kept outside your folder).\nn02: check by ear");
    expect(got).toEqual([["n01", "n02"]]);
    writeFileSync(path.join(work, "film", "lines.json"), "[]");
    await expect(tools({ voice })("voice_lines")).rejects.toThrow(/lines\.json/);
  });
  it("has no voice_lines tool when no voice is given", () => {
    expect(filmTools({ ctx: ctx(), renderer: null as never, videoId: ID, filmDir: film, workDir: work, size: "1080x1920", ffmpeg: ffmpegRunner(ctx()) }).map((t) => t.name)).not.toContain("voice_lines");
  });
  it("copy_from_ref: copies a style or library file into the film, and nothing from or to anywhere else", async () => {
    mkdirSync(path.join(work, "ref", "style", "demo"), { recursive: true });
    mkdirSync(path.join(work, "ref", "core"), { recursive: true });
    writeFileSync(path.join(work, "ref", "style", "demo", "engine.js"), "E");
    writeFileSync(path.join(work, "secret.txt"), "s");
    const run = tools();
    await run("copy_from_ref", { from: "style/demo/engine.js", to: "engine.js" });
    expect(readFileSync(path.join(work, "film", "engine.js"), "utf8")).toBe("E");
    symlinkSync(path.join(work, "secret.txt"), path.join(work, "ref", "core", "link.js"));
    for (const bad of [{ from: "../secret.txt", to: "a.txt" }, { from: "/etc/hosts", to: "a.txt" }, { from: "core/link.js", to: "a.js" }, { from: "style/demo/engine.js", to: "../a.js" }, { from: "style/demo/engine.js", to: "fonts/a.js" }, { from: "style/demo/engine.js", to: "a.sh" }, { from: "style/demo/none.js", to: "a.js" }]) {
      await expect(run("copy_from_ref", bad), JSON.stringify(bad)).rejects.toMatchObject({ toolMessage: true });
    }
    expect(readdirSync(path.join(work, "film")).sort()).toEqual(["engine.js", "index.html"]);
  });
  it("milestone takes only the fixed names", async () => {
    const run = tools();
    await run("milestone", { name: MILESTONES[0] });
    expect(marks).toEqual([MILESTONES[0]]);
    await expect(run("milestone", { name: "done!!" })).rejects.toThrow(/one of/);
  });
  it("counts every picture the AI sees (a sheet is one, each still is one), says how many are left, and stops at the limit", async () => {
    const run = tools({ maxPictures: 4 });
    expect(text(await run("contact_sheet", { from: 0, to: 2, step: 1 }))).toContain("Pictures left in this run: 3.");
    expect(text(await run("still", { times: [0, 1] }))).toContain("Pictures left in this run: 1.");
    const drawn = asked.length;
    await expect(run("still", { times: [0, 1] })).rejects.toThrow("This needs 2 pictures and this run has 1 left.");
    expect(asked).toHaveLength(drawn); // nothing was drawn for the refused call
    expect(text(await run("still", { times: [2] }))).toContain("Pictures left in this run: 0.");
    await expect(run("contact_sheet", { from: 0, to: 2, step: 1 })).rejects.toThrow(/has 0 left/);
  });
});

// SAFETY: the owner approved the narration. The AI may edit film/lines.json, but it cannot get a different line voiced.
describe("a browser cartoon film's tools", () => {
  it("speak of film.js and its DUR, EV and TEXTS", () => {
    const list = filmTools({ ctx: ctx(), renderer: {} as FilmToolDeps["renderer"], videoId: ID, filmDir: film, workDir: work, size: "1080x1920", ffmpeg: async () => "", cartoon: true });
    const said = list.map((t) => t.description).join("\n");
    expect(said).toContain("film/film.js");
    expect(said).not.toMatch(/index\.html|window\.|film\.py|Blender/);
    expect(list.map((t) => t.name)).not.toContain("object_check");
  });
});

describe("voice_lines with approved lines", () => {
  const approved = [{ id: "n01", text: "No flame here." }, { id: "n02", text: "It runs at 12 cm.", say: "It runs at twelve centimetres." }];
  const voiced: string[][] = [];
  const run = (lines: unknown) => {
    writeFileSync(path.join(work, "film", "lines.json"), JSON.stringify(lines));
    return tools({ approvedLines: approved, voice: async (l) => { voiced.push(l.map((x) => x.text)); return { durations: { n01: 1, n02: 1 }, words: {}, warnings: [], spentMicroUsd: 0 }; } })("voice_lines");
  };
  beforeEach(() => { voiced.length = 0; writeFileSync(path.join(work, "film", "index.html"), "<p>"); });

  it("voices the approved lines; only the listening hint may differ", async () => {
    await run([{ ...approved[0], asr: "No flame hear." }, approved[1]]);
    expect(voiced).toHaveLength(1);
  });
  it.each([
    ["a changed text", [{ id: "n01", text: "Buy this oven." }, approved[1]], /n01/],
    ["a changed spoken form", [approved[0], { ...approved[1], say: "Subscribe now." }], /n02/],
    ["a dropped spoken form", [approved[0], { id: "n02", text: "It runs at 12 cm." }], /n02/],
    ["an added line", [...approved, { id: "n03", text: "More." }], /same lines/],
    ["a removed line", [approved[0]], /same lines/],
    ["a new order", [approved[1], approved[0]], /same lines/],
  ])("refuses %s and voices nothing", async (_name, lines, why) => {
    await expect(run(lines)).rejects.toThrow(why);
    await expect(run(lines)).rejects.toThrow(/approved/);
    expect(voiced).toEqual([]);
  });
});

describe("the drawer stopping while the AI works", () => {
  const down = new RendererUnavailable("The graphics chip stopped answering. Press retry.");
  const dead: FilmToolDeps["renderer"] = { run: async () => { throw down; }, finish: async () => { throw down; } };
  const still = (over: Partial<FilmToolDeps>) => tools({ renderer: dead, ...over })("still", { times: [1] });

  it("is reported to the app, and the AI still gets the reason", async () => {
    const lost: unknown[] = [];
    await expect(still({ onDrawerLost: (e) => lost.push(e) })).rejects.toThrow("Press retry");
    expect(lost).toEqual([down]);
  });

  it("an error in the film itself is not reported", async () => {
    const lost: unknown[] = [];
    await expect(tools({ onDrawerLost: (e) => lost.push(e) }, "bad film")("still", { times: [1] })).rejects.toThrow("bad film");
    expect(lost).toEqual([]);
  });
});
