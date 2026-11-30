import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StageContext } from "@/server/core/stage-handler";
import { parseWav, wavSeconds } from "@/server/providers/voice/wav";
import { runChild, type ChildSpec } from "@/server/render/child";
import { audioSeconds, GAP_S, joinWithGaps, prepareLine, trimmedWav } from "@/worker/stages/voice-audio";
import { assertFfprobeAvailable } from "../support/tools";

// The real ffmpeg/ffprobe through the real child runner: argument shapes are checked by what the files really become.
let dir: string;
const ff = (...a: string[]) => execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", ...a]);
const mix = { runChild: (s: ChildSpec) => runChild(s), audioRoot: "" };
const ctx = () => ({ attemptDir: dir, signal: new AbortController().signal, claim: { stageRunId: "voice-audio-test" } }) as unknown as StageContext;

beforeAll(() => {
  assertFfprobeAvailable();
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), "voice-audio-")));
  ff("-f", "lavfi", "-i", "sine=f=220:d=2", "-ar", "44100", "-ac", "2", path.join(dir, "in.wav"));
  ff("-f", "lavfi", "-i", "sine=f=220:d=2", "-c:a", "aac", path.join(dir, "in.m4a"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("voice audio with the real ffmpeg", () => {
  it("ffprobe reads the length of compressed audio", async () => {
    expect(await audioSeconds(mix, ctx(), path.join(dir, "in.m4a"))).toBeGreaterThan(1.9);
    expect(await audioSeconds(mix, ctx(), path.join(dir, "in.m4a"))).toBeLessThan(2.3);
  });
  it("prepareLine makes mono 16-bit 24 kHz WAV, and a speed-up shortens it by the factor", async () => {
    const plain = await prepareLine(mix, ctx(), path.join(dir, "in.m4a"), path.join(dir, "p.wav"), 1);
    const fast = await prepareLine(mix, ctx(), path.join(dir, "in.m4a"), path.join(dir, "f.wav"), 1.1);
    expect(plain.fmt.readUInt16LE(2)).toBe(1); // mono
    expect(plain.fmt.readUInt32LE(4)).toBe(24000);
    expect(plain.fmt.readUInt16LE(14)).toBe(16);
    expect(wavSeconds(fast) / wavSeconds(plain)).toBeGreaterThan(0.86);
    expect(wavSeconds(fast) / wavSeconds(plain)).toBeLessThan(0.95);
  });
  it("joinWithGaps puts 120 ms of 16-bit silence between lines", async () => {
    const a = await prepareLine(mix, ctx(), path.join(dir, "in.wav"), path.join(dir, "a.wav"), 1);
    const joined = parseWav(joinWithGaps([a, a]));
    expect(wavSeconds(joined)).toBeCloseTo(2 * wavSeconds(a) + GAP_S, 2);
    expect(readFileSync(path.join(dir, "a.wav")).length).toBeGreaterThan(44);
  });
});

/** Integrated loudness of a file, as ffmpeg's ebur128 sums it up. */
const lufs = (file: string): number => {
  const log = spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-i", file, "-af", "ebur128", "-f", "null", "-"], { encoding: "utf8" }).stderr;
  return Number([...log.matchAll(/^\s+I:\s+(-?[\d.]+) LUFS/gm)].at(-1)?.[1]);
};

describe("trimmedWav (a film line)", () => {
  it("keeps a short line at normal loudness and cuts its quiet end", async () => {
    ff("-f", "lavfi", "-i", "anoisesrc=c=pink:r=24000:d=2.9:a=0.3:s=3", "-af", "volume='0.35+0.65*abs(sin(7*t))':eval=frame,apad=pad_dur=0.5", "-ac", "1", path.join(dir, "line.wav"));
    const seconds = await trimmedWav(mix, ctx(), path.join(dir, "line.wav"), path.join(dir, "t.wav"));
    expect(seconds).toBeLessThan(3.2);
    expect(Math.abs(lufs(path.join(dir, "t.wav")) + 16)).toBeLessThan(4);
  });

  // The app image's ffmpeg (5.1) gets loudnorm badly wrong on clips under about 3 s (as low as -50 LUFS, or far too loud when
  // padded with silence). This machine's ffmpeg does not show it, so the method is pinned: measure, then one fixed gain.
  it("levels a film line with one measured gain and a limiter, never with loudnorm", async () => {
    const calls: string[] = [];
    const spy = { audioRoot: "", runChild: (s: ChildSpec) => { calls.push(s.args[s.args.indexOf("-af") + 1] ?? ""); return runChild(s); } };
    await trimmedWav(spy, ctx(), path.join(dir, "in.wav"), path.join(dir, "o.wav"));
    expect(calls.join(" ")).not.toContain("loudnorm");
    expect(calls.at(-1)).toMatch(/^volume=-?[\d.]+dB,alimiter=.*,silenceremove=/);
  });

  // The real recording that came out almost silent (2026-11-29). Made-up audio does not trigger it, and only the app image's
  // ffmpeg (5.1) shows it, so this runs there. The recording is a real voice: it is never committed.
  it.skipIf(!process.env.FILM_L02_WAV)("keeps the recorded line that came out silent at normal loudness", async () => {
    copyFileSync(process.env.FILM_L02_WAV!, path.join(dir, "real.wav"));
    const inImage = {
      audioRoot: "",
      runChild: (s: ChildSpec) => runChild({ ...s, command: "docker", args: ["run", "--rm", "--network", "none", "--user", `${process.getuid!()}`, "-v", `${dir}:${dir}`, "-w", dir, "--entrypoint", s.command, "ytstudio-app:dev", ...s.args] }),
    };
    await trimmedWav(inImage as typeof mix, ctx(), path.join(dir, "real.wav"), path.join(dir, "real-out.wav"));
    expect(Math.abs(lufs(path.join(dir, "real-out.wav")) + 16)).toBeLessThan(4);
  });
});
