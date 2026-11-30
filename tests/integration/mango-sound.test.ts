import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import type { StageContext } from "@/server/core/stage-handler";
import { createDockerRunner } from "@/server/providers/renderer/container-runner";
import { mixAndJoin } from "@/server/mango/sound";
import { runChild } from "@/server/render/child";
import { assertDockerUp } from "../support/infra";
import { removeStorageRoot } from "../support/storage";

// The real sound container. Needs: npm run image:mango-sound.
const run = promisify(execFile);
const runner = createDockerRunner({ runChild: (s) => runChild(s) });
let root: string;
beforeAll(async () => {
  await assertDockerUp();
  await run("docker", ["image", "inspect", "ytstudio-mango-sound:dev"]);
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "msnd-")));
}, 60_000);
afterAll(() => removeStorageRoot(root));

async function film(id: string, mixPy?: string) {
  const dir = path.join(root, "videos", id, "mango");
  const attemptDir = path.join(root, "videos", id, "attempt-1");
  mkdirSync(dir, { recursive: true });
  mkdirSync(attemptDir, { recursive: true });
  if (mixPy === undefined) copyFileSync("tests/fixtures/mango-film/mix.py", path.join(dir, "mix.py"));
  else writeFileSync(path.join(dir, "mix.py"), mixPy);
  writeFileSync(path.join(dir, "events.json"), JSON.stringify({ dur: 3, ev: [{ t: 0.2, type: "whoosh" }, { t: 1.6, type: "ding" }] }));
  await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=360x640:r=24:d=3", "-pix_fmt", "yuv420p", path.join(dir, "video.mp4")]);
  const ctx = (timeoutS = 120) => ({
    stage: { name: "render", videoId: id }, claim: { stageRunId: id, fence: 1 }, signal: new AbortController().signal, attemptDir,
    config: buildEngineConfig(new Map([["render.timeout_s", timeoutS]])), log: () => undefined, nextStep: () => 0, paid: async () => { throw new Error("no paid calls"); },
  }) as unknown as StageContext;
  return { dir, attemptDir, ctx };
}
const leftovers = async (id: string) => (await run("docker", ["ps", "-aq", "--filter", `name=ytstudio-render-${id}-`])).stdout.trim();
const go = (f: Awaited<ReturnType<typeof film>>, timeoutS?: number) => mixAndJoin(f.ctx(timeoutS), { runner, filmDir: f.dir, fps: 24, grain: 2 });

describe("film sound container", () => {
  it("mixes the test film and joins it to the picture at -14 LUFS", async () => {
    const f = await film(`ms-ok-${process.pid}`);
    const r = await go(f);
    expect(r.finalPath).toBe(path.join(f.attemptDir, "final.mp4"));
    const streams = (await run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", r.finalPath])).stdout;
    expect(streams).toContain("video");
    expect(streams).toContain("audio");
    const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", r.finalPath, "-vn", "-af", "ebur128", "-f", "null", "-"]);
    const lufs = Number([...stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1)![1]);
    expect(lufs).toBeGreaterThan(-15);
    expect(lufs).toBeLessThan(-13);
    expect(readdirSync(f.attemptDir).filter((x) => x.startsWith("sound-"))).toEqual([]);
  }, 300_000);

  it("gives the script the film's voice folder", async () => {
    const f = await film(`ms-voice-${process.pid}`, `import os, shutil\nopen("voice/n01.wav", "rb").close()\nos.makedirs("out", exist_ok=True)\nshutil.copy("voice/n01.wav", "out/mix.wav")\n`);
    mkdirSync(path.join(f.dir, "voice"));
    await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=f=300:d=3", "-ar", "24000", path.join(f.dir, "voice", "n01.wav")]);
    await expect(go(f)).resolves.toMatchObject({ finalPath: expect.stringContaining("final.mp4") });
  }, 120_000);

  it("has no network", async () => {
    const f = await film(`ms-net-${process.pid}`, `import socket\nsocket.create_connection(("1.1.1.1", 443), timeout=3)\n`);
    await expect(go(f)).rejects.toThrow(/sound step failed/);
  }, 120_000);

  it("stops a script that never ends and removes the container", async () => {
    const id = `ms-loop-${process.pid}`;
    const f = await film(id, "while True:\n    pass\n");
    await expect(go(f, 5)).rejects.toThrow(/too long/);
    expect(await leftovers(id)).toBe("");
  }, 120_000);

  it("does not copy back a link, and does not take a film folder holding one", async () => {
    const f = await film(`ms-out-${process.pid}`, `import os\nos.symlink("/etc/passwd", "/out/mix.wav")\nos.makedirs("out", exist_ok=True)\n`);
    await expect(go(f)).rejects.toThrow(/sound step/);
    expect(existsSync(path.join(f.attemptDir, "mix.wav"))).toBe(false);
    const g = await film(`ms-in-${process.pid}`);
    symlinkSync("/etc/hosts", path.join(g.dir, "notes.txt"));
    await expect(go(g)).rejects.toThrow(/link/);
    rmSync(path.join(g.dir, "notes.txt"));
  }, 120_000);
});
