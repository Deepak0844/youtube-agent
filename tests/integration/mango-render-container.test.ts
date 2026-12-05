import { execFile } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildEngineConfig } from "@/server/core/engine-config";
import type { StageContext } from "@/server/core/stage-handler";
import type { MangoJob } from "@/server/mango/jobs";
import { createDockerRunner } from "@/server/providers/renderer/container-runner";
import { runChild } from "@/server/render/child";
import { assertDockerUp } from "../support/infra";
import { removeStorageRoot } from "../support/storage";

// The real processor drawing container. Needs: npm run image:mango-render.
const run = promisify(execFile);
const runner = createDockerRunner({ runChild: (s) => runChild(s) });
let root: string;
beforeAll(async () => {
  await assertDockerUp();
  await run("docker", ["image", "inspect", "aistudio-mango-render:dev"]);
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "mrnd-")));
}, 60_000);
afterAll(() => removeStorageRoot(root));

async function draw(id: string, job: MangoJob, opts: { page?: string; timeoutS?: number } = {}) {
  const film = path.join(root, "videos", id, "mango");
  const outDir = path.join(root, "videos", id, "out");
  mkdirSync(film, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  chmodSync(outDir, 0o777);
  if (opts.page) writeFileSync(path.join(film, "index.html"), opts.page);
  else copyFileSync("tests/fixtures/mango-film/index.html", path.join(film, "index.html"));
  const progress: number[] = [];
  const ctx = {
    stage: { name: "render", videoId: id }, claim: { stageRunId: id, fence: 1 }, signal: new AbortController().signal, attemptDir: outDir,
    config: buildEngineConfig(new Map()), log: () => undefined, progress: (p: number) => progress.push(p),
  } as unknown as StageContext;
  const lim = buildEngineConfig(new Map()).render;
  const res = await runner.run(ctx, {
    kind: "mango-render", name: `aistudio-render-${id}-aaaa1111`, inDir: film, outDir,
    config: { timeoutS: opts.timeoutS ?? 600, cpus: lim.cpus, memoryMb: lim.memoryMb, pids: lim.pids }, film: { size: "1080x1920", job },
  });
  return { ...res, outDir, progress };
}
const leftovers = async (id: string) => (await run("docker", ["ps", "-aq", "--filter", `name=aistudio-render-${id}-`])).stdout.trim();

describe("processor drawing container", () => {
  it("exports the events, checks the reading time and draws stills", async () => {
    const e = await draw(`mr-ev-${process.pid}`, { kind: "events" });
    expect(e.r.code, e.tail.join("\n")).toBe(0);
    expect(JSON.parse(readFileSync(path.join(e.outDir, "events.json"), "utf8")).dur).toBe(3);
    const c = await draw(`mr-rc-${process.pid}`, { kind: "readcheck" });
    expect(c.r.code, c.tail.join("\n")).toBe(0);
    const s = await draw(`mr-st-${process.pid}`, { kind: "stills", times: [1.5] });
    expect(s.r.code, s.tail.join("\n")).toBe(0);
    expect(existsSync(path.join(s.outDir, "stills", "t_1.5.jpg"))).toBe(true);
  }, 600_000);

  it("draws the whole video at full size and reports percent", async () => {
    const v = await draw(`mr-vid-${process.pid}`, { kind: "video", fps: 24, workers: 2 });
    expect(v.r.code, v.tail.join("\n")).toBe(0);
    const probe = (await run("ffprobe", ["-v", "error", "-show_entries", "stream=width,height,nb_frames", "-of", "csv=p=0", path.join(v.outDir, "video.mp4")])).stdout.trim();
    expect(probe).toMatch(/^1080,1920,72,?$/); // some ffprobe builds add a trailing comma
    expect(v.progress.at(-1)).toBe(100);
  }, 600_000);

  it("a page that never becomes ready is stopped at the time limit and leaves no container", async () => {
    const id = `mr-hang-${process.pid}`;
    const r = await draw(id, { kind: "events" }, { page: "<!doctype html><title>never ready</title>", timeoutS: 15 });
    expect(r.r.timedOut).toBe(true);
    expect(await leftovers(id)).toBe("");
  }, 120_000);
});
