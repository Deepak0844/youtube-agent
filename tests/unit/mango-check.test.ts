import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NotProcessedError } from "@/server/core/error-class";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { renderAndCheck, srtOf, type CheckDeps } from "@/server/mango/check";
import { ffmpegRunner } from "@/server/mango/tools";

// The finished film and the checks the app runs on it. The renderer is a stand-in that makes real files with ffmpeg.
const ID = "01890f3e-1111-7222-8333-123456789abc";
let root: string;
const dir = (...p: string[]) => path.join(root, ...p);
beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "mcheck-")));
  for (const d of ["work/film", "film", "attempt", "out"]) mkdirSync(dir(d), { recursive: true });
  writeFileSync(dir("work/film/index.html"), "<p>");
  writeFileSync(dir("work/film/TREATMENT.md"), "# T");
  writeFileSync(dir("work/film/CREDITS"), "Picture: drawn in code. engine.js from the Lemo-Opuscar library.");
  writeFileSync(dir("work/film/cues.json"), JSON.stringify([{ t0: 0.5, t1: 2, text: "No flame at all here" }]));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ctx = () => ({ attemptDir: dir("attempt"), signal: new AbortController().signal, claim: { stageRunId: "r1" }, log: () => undefined }) as unknown as StageContext;
function deps(o: { volume?: string; video?: string; dur?: number; readcheck?: string[]; readcode?: number; allowNoTexts?: boolean; heard?: string; drawFails?: string; helperDown?: boolean } = {}): CheckDeps {
  const dur = o.dur ?? 4;
  return {
    ctx: ctx(), videoId: ID, filmDir: dir("film"), workDir: dir("work"), outDir: dir("out"), size: "1080x1920", seconds: [3, 5], lang: "en", ffmpeg: ffmpegRunner(ctx()),
    ...(o.allowNoTexts !== undefined && { allowNoTexts: o.allowNoTexts }),
    narration: "No flame at all here",
    transcriber: { transcribe: async () => (o.heard ?? "no flame at all here").split(" ").map((word, i) => ({ word, startS: i, endS: i + 1 })) },
    renderer: {
      async run(_c, req) {
        if (req.job.kind === "events") { writeFileSync(dir("film", "events.json"), JSON.stringify({ dur, ev: [] })); return { where: "gpu", files: ["events.json"], code: 0, lines: [] }; }
        if (req.job.kind === "video") {
          if (o.helperDown) throw new NotProcessedError("The render helper stopped. Press retry.");
          if (o.drawFails) throw new KnownFailure(o.drawFails);
          writeFileSync(dir("film", "video.mp4"), "v");
          return { where: "gpu", files: ["video.mp4"], code: 0, lines: [] };
        }
        if (req.job.kind === "stills") { mkdirSync(dir("film", "stills"), { recursive: true }); writeFileSync(dir("film", "stills", `t_${req.job.times[0]}.jpg`), "poster"); return { where: "gpu", files: [`stills/t_${req.job.times[0]}.jpg`], code: 0, lines: [] }; }
        return { where: "gpu", files: [], code: o.readcode ?? (o.readcheck ? 1 : 0), lines: o.readcheck ?? [] };
      },
      async finish() {
        const finalPath = dir("attempt", "final.mp4");
        execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", o.video ?? `testsrc2=s=360x640:r=24:d=${dur}`, "-f", "lavfi", "-i", `sine=f=300:d=${dur}`, "-af", o.volume ?? "loudnorm=I=-14", "-t", String(dur), "-pix_fmt", "yuv420p", finalPath]);
        return { finalPath, mixPath: finalPath };
      },
    },
  };
}

describe("renderAndCheck", () => {
  it("a good film passes and its files are saved together", async () => {
    const r = await renderAndCheck(deps());
    expect(r.failures).toEqual([]);
    expect(r.finalPath).toBe(dir("out", "final.mp4"));
    for (const f of ["final.mp4", "subtitles.srt", "poster.jpg", "TREATMENT.md", "CREDITS"]) expect(existsSync(dir("out", f)), f).toBe(true);
    expect(readFileSync(dir("out", "subtitles.srt"), "utf8")).toBe("1\n00:00:00,500 --> 00:00:02,000\nNo flame at all here\n");
  }, 60_000);
  it("reports a quiet mix, a black stretch, a wrong length, unreadable text and words that are not heard", async () => {
    expect((await renderAndCheck(deps({ volume: "volume=-25dB" }))).failures.join()).toMatch(/loudness is -\d+(\.\d)? LUFS/);
    expect((await renderAndCheck(deps({ video: "color=c=black:s=360x640:r=24:d=4" }))).failures.join()).toMatch(/black from 0/);
    expect((await renderAndCheck(deps({ dur: 20 }))).failures.join()).toMatch(/film is 20 s long; the brief asks for 3 to 5/);
    expect((await renderAndCheck(deps({ readcheck: ["BAD cap need 3s got 1s"] }))).failures.join()).toMatch(/BAD cap/);
    expect((await renderAndCheck(deps({ heard: "something else" }))).failures.join()).toMatch(/narration words are heard/);
  }, 120_000);
  it("captions must carry the approved lines word for word; split cues and punctuation are fine", async () => {
    mkdirSync(dir("work/film"), { recursive: true });
    const lines = [{ id: "n01", text: "No flame, at all here." }];
    writeFileSync(dir("work/film/lines.json"), JSON.stringify(lines));
    const run = async (...texts: string[]) => {
      writeFileSync(dir("work/film/cues.json"), JSON.stringify(texts.map((text, i) => ({ t0: i, t1: i + 1, text }))));
      return (await renderAndCheck({ ...deps(), approvedLines: lines })).failures.join();
    };
    expect(await run("No flame", "at all here", "Part 2 next")).toBe("");
    expect(await run("No flame here")).toMatch(/captions do not match the approved line n01/);
  }, 60_000);
  it("finds a sign-off in the film's files, but not in CREDITS", async () => {
    writeFileSync(dir("work/film/film.js"), "text('Lemo Lab × Claude Opus 5.5')");
    expect((await renderAndCheck(deps())).failures.join()).toMatch(/sign-off in film\.js/);
  }, 60_000);
  it("stamps before the checks run, and a stamp failure is not a failure to fix", async () => {
    const seen: string[] = [];
    const d = deps();
    d.stamp = async (file) => { seen.push(`stamp ${path.basename(file)}`); };
    d.blocking = async () => { seen.push("blocking"); return []; };
    await renderAndCheck(d);
    expect(seen).toEqual(["stamp final.mp4", "blocking"]);
    d.stamp = async () => { throw new KnownFailure("The watermark could not be added: x"); };
    await expect(renderAndCheck(d)).rejects.toThrow(/watermark/);
  }, 60_000);
  it("a film that cannot be drawn is a failure to fix, not a crash", async () => {
    const r = await renderAndCheck(deps({ drawFails: "The drawing step failed (exit 1). Last lines: [pageerror] boom" }));
    expect(r).toEqual({ finalPath: "", failures: ["The drawing step failed (exit 1). Last lines: [pageerror] boom"] });
  });
  it("allows exit code 2 (no extra labels) only when allowNoTexts is enabled", async () => {
    const lines = ["readcheck: NOT CHECKED — window.TEXTS(t) never returned any text over the whole film. This is not a pass."];
    expect((await renderAndCheck(deps({ readcode: 2, readcheck: lines, allowNoTexts: true }))).failures).toEqual([]);
    expect((await renderAndCheck(deps({ readcode: 2, readcheck: lines }))).failures.join()).toMatch(/reading time/);
  }, 60_000);
  it("a render helper that stopped is no fault of the film: it is raised, so no fix round is paid for", async () => {
    await expect(renderAndCheck(deps({ helperDown: true }))).rejects.toBeInstanceOf(NotProcessedError);
  });
});

describe("srtOf", () => {
  it("cuts overlaps and refuses what is not a cue list", () => {
    expect(srtOf('[{"t0":2,"t1":9,"text":"b"},{"t0":0,"t1":3,"text":"a"}]')).toBe("1\n00:00:00,000 --> 00:00:02,000\na\n\n2\n00:00:02,000 --> 00:00:09,000\nb\n");
    for (const bad of ["x", "{}", '[{"t0":2,"t1":1,"text":"a"}]', '[{"t0":0,"text":"a"}]']) expect(srtOf(bad), bad).toBeNull();
  });
});

// What the studio's final Check would block goes to the AI's fix round too: a paid film must not pass here and then be
// unpublishable. After the plan is approved, the speech is compared with the approved lines, and the file must match them.
describe("renderAndCheck for a film made from the app", () => {
  const approved = [{ id: "n01", text: "No flame at all here" }];
  beforeEach(() => writeFileSync(dir("work/film/lines.json"), JSON.stringify(approved)));

  it("tells the fix round what the final Check would block, and keeps the film", async () => {
    let checked = "";
    const r = await renderAndCheck({ ...deps(), approvedLines: approved, blocking: async (file) => { checked = file; return ["The first frame is black, so the video starts without a composed picture."]; } });
    expect(checked).toBe(dir("out", "final.mp4"));
    expect(r.failures).toEqual(["The first frame is black, so the video starts without a composed picture."]);
    expect(r.finalPath).toBe(dir("out", "final.mp4"));
  }, 60_000);
  it("compares the speech with the approved lines", async () => {
    const r = await renderAndCheck({ ...deps(), narration: "something else entirely", approvedLines: approved });
    expect(r.failures).toEqual([]);
  }, 60_000);
  it("fails a lines file that no longer matches what was approved", async () => {
    writeFileSync(dir("work/film/lines.json"), JSON.stringify([{ id: "n01", text: "Buy this oven today." }]));
    const r = await renderAndCheck({ ...deps(), approvedLines: approved });
    expect(r.failures).toEqual([expect.stringMatching(/lines\.json does not match the approved lines: Line n01/)]);
  }, 60_000);
});
