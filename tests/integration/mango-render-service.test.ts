import { execFile } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dockerDeps } from "../../infra/render-runner/docker";
import { createRunnerServer } from "../../infra/render-runner/server";
import { buildEngineConfig } from "@/server/core/engine-config";
import type { StageContext } from "@/server/core/stage-handler";
import { mangoRenderer } from "@/server/mango/renderer";
import { createHttpRunner } from "@/server/providers/renderer/container-runner";
import { RENDER_IMAGE } from "@/server/render/runner";
import { assertDockerUp } from "../support/infra";
import { removeStorageRoot } from "../support/storage";

// A film drawn and mixed through the render service, as compose does it. Needs the three images (render, mango-render, mango-sound).
const run = promisify(execFile);
const TOKEN = "m".repeat(32);
let root: string;
let server: Server;
let url = "";
beforeAll(async () => {
  await assertDockerUp();
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "msvc-")));
  server = createRunnerServer({ ...dockerDeps({ token: TOKEN, root, hostRoot: root, image: RENDER_IMAGE }), cleanupDelayMs: 200 });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);
afterAll(async () => {
  server?.closeAllConnections();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  removeStorageRoot(root);
});

describe("film jobs through the render service", () => {
  it("draws the test film on the processor, then mixes and joins it", async () => {
    const id = "00000000-0000-7000-8000-00000000ab01";
    const film = path.join(root, "videos", id, "mango");
    const attemptDir = path.join(root, "videos", id, "attempt-1");
    mkdirSync(film, { recursive: true });
    mkdirSync(attemptDir, { recursive: true });
    for (const f of ["index.html", "mix.py"]) copyFileSync(path.join("tests/fixtures/mango-film", f), path.join(film, f));
    const progress: number[] = [];
    const ctx = {
      stage: { name: "render", videoId: id }, claim: { stageRunId: `svc-${process.pid}`, fence: 1 }, signal: new AbortController().signal, attemptDir,
      config: buildEngineConfig(new Map()), log: () => undefined, progress: (p: number) => progress.push(p),
    } as unknown as StageContext;
    const renderer = mangoRenderer({ root, helper: null, runner: createHttpRunner({ url, token: TOKEN, storageRoot: root }), workerId: "w-it" });
    await renderer.run(ctx, { videoId: id, size: "1080x1920", job: { kind: "events" } });
    expect((await renderer.run(ctx, { videoId: id, size: "1080x1920", job: { kind: "video", fps: 24, workers: 2 } })).where).toBe("cpu");
    expect(progress.at(-1)).toBe(100);
    const done = await renderer.finish(ctx, id, { fps: 24, grain: 2 });
    const streams = (await run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", done.finalPath])).stdout;
    expect(streams).toContain("video");
    expect(streams).toContain("audio");
  }, 600_000);
});
