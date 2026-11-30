import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import type { StageContext } from "@/server/core/stage-handler";
import { mangoRenderer } from "@/server/mango/renderer";
import { ffmpegRunner, filmTools } from "@/server/mango/tools";
import { createDockerRunner } from "@/server/providers/renderer/container-runner";
import { runChild } from "@/server/render/child";
import { assertDockerUp } from "../support/infra";
import { removeStorageRoot } from "../support/storage";

// The AI's tools on the real containers (processor drawing, sound). Needs the two film images.
const ID = "00000000-0000-7000-8000-00000000cd01";
let root: string;
beforeAll(async () => {
  await assertDockerUp();
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "mreal-")));
}, 60_000);
afterAll(() => removeStorageRoot(root));

describe("film tools on the real renderers", () => {
  it("draws frames, exports events, checks reading time and mixes the sound", async () => {
    const work = path.join(root, "work");
    const filmDir = path.join(root, "videos", ID, "mango");
    const attemptDir = path.join(root, "videos", ID, "attempt-1");
    for (const d of [path.join(work, "film"), filmDir, attemptDir]) mkdirSync(d, { recursive: true });
    for (const f of ["index.html", "mix.py"]) copyFileSync(path.join("tests/fixtures/mango-film", f), path.join(work, "film", f));
    const ctx = {
      stage: { name: "render", videoId: ID }, claim: { stageRunId: `real-${process.pid}`, fence: 1 }, signal: new AbortController().signal, attemptDir,
      config: buildEngineConfig(new Map()), log: () => undefined, progress: () => undefined,
    } as unknown as StageContext;
    const renderer = mangoRenderer({ root, helper: null, runner: createDockerRunner({ runChild: (s) => runChild(s) }) });
    const tools = filmTools({ ctx, renderer, videoId: ID, filmDir, workDir: work, size: "1080x1920", ffmpeg: ffmpegRunner(ctx) });
    const run = (name: string, args: unknown = {}) => tools.find((t) => t.name === name)!.run(args);
    expect((await run("still", { times: [1.5] })).filter((c) => c.type === "image")).toHaveLength(1);
    expect((await run("events"))[0]).toMatchObject({ text: "length 3 s, 2 events: 0.2 whoosh, 1.6 ding" });
    expect((await run("readcheck"))[0]).toMatchObject({ text: "readcheck: all texts pass" });
    expect((await run("sound_check"))[0]).toMatchObject({ text: expect.stringMatching(/^mix ok: -1[345](\.\d+)? LUFS/) });
    expect(existsSync(path.join(filmDir, "video.mp4"))).toBe(false);
  }, 600_000);
});
