import { execFile } from "node:child_process";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dockerDeps } from "../../infra/render-runner/docker";
import { createRunnerServer } from "../../infra/render-runner/server";
import { buildEngineConfig } from "@/server/core/engine-config";
import type { StageContext } from "@/server/core/stage-handler";
import { createHttpRunner } from "@/server/providers/renderer/container-runner";
import { createThumbnailRenderer } from "@/server/providers/renderer/thumbnail-container";
import { RENDER_IMAGE } from "@/server/render/runner";
import { removeStorageRoot } from "../support/storage";

// The render service for real: real docker, the real render image, the real thumbnail render, through the HTTP client the worker uses.
// Skips cleanly when Docker or the image is not there.
const run = promisify(execFile);
const ready = await run("docker", ["image", "inspect", RENDER_IMAGE]).then(() => true, () => false);

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aistudio-rrun-")));
const TOKEN = "i".repeat(32);
let server: Server;
let url = "";
afterAll(async () => {
  server?.closeAllConnections?.();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  removeStorageRoot(root);
});

beforeAll(async () => {
  if (!ready) return;
  // Same machine, same path: the service's data root and the daemon's host path are the same folder here.
  server = createRunnerServer({ ...dockerDeps({ token: TOKEN, root, hostRoot: root, image: RENDER_IMAGE }), cleanupDelayMs: 200 });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

const runner = () => createHttpRunner({ url, token: TOKEN, storageRoot: root });
const leftovers = async (id: string) => (await run("docker", ["ps", "-aq", "--filter", `name=aistudio-render-${id}-`])).stdout.trim();

function setup(id: string, settings: [string, unknown][] = [], signal = new AbortController().signal) {
  const attemptDir = path.join(root, "videos", id, "attempt-1");
  mkdirSync(attemptDir, { recursive: true });
  mkdirSync(path.join(root, "assets", "j1"), { recursive: true });
  copyFileSync("tests/fixtures/assets/plain.png", path.join(root, "assets", "j1", "main.png"));
  const progress: number[] = [];
  const ctx = {
    stage: { name: "render", videoId: id }, claim: { stageRunId: id, fence: 1 }, config: buildEngineConfig(new Map(settings)), signal, attemptDir,
    log: () => undefined, progress: (p: number) => progress.push(p), nextStep: () => 0, paid: async () => { throw new Error("no paid calls"); },
  } as unknown as StageContext;
  const renderer = createThumbnailRenderer({ root, runner: runner(), workerId: "w-it" });
  const args = { title: "Why the sea is salty", seed: id, pictureRef: "assets/j1/main.png", outFile: "thumbnail.png" };
  return { ctx, renderer, args, attemptDir, progress };
}

describe.skipIf(!ready)("the render service, for real", () => {
  it("draws the 1280x720 card, reports progress, and leaves no container", async () => {
    const id = `rr-ok-${process.pid}`;
    const { ctx, renderer, args, attemptDir, progress } = setup(id);
    const r = await renderer.draw(ctx, args);
    expect(r.outPath).toBe(path.join(attemptDir, "thumbnail.png"));
    expect(progress).toContain(100);
    expect(await leftovers(id)).toBe("");
  }, 300_000);

  it("a render over its time limit is stopped by the service and its container removed", async () => {
    const id = `rr-slow-${process.pid}`;
    const { ctx, renderer, args } = setup(id, [["render.timeout_s", 1]]);
    await expect(renderer.draw(ctx, args)).rejects.toThrow(/too long/);
    await new Promise((res) => setTimeout(res, 500));
    expect(await leftovers(id)).toBe("");
  }, 120_000);

  it("aborting the stage stops the render within seconds and leaves no container", async () => {
    const id = `rr-abort-${process.pid}`;
    const ac = new AbortController();
    const { ctx, renderer, args } = setup(id, [], ac.signal);
    const p = renderer.draw(ctx, args).catch((e: unknown) => e);
    const t0 = Date.now();
    // The container is running: wait for the container itself, not for progress lines (the card ends about when progress shows, so the container could already be gone).
    while ((await leftovers(id)) === "" && Date.now() - t0 < 120_000) await new Promise((res) => setTimeout(res, 100));
    expect(await leftovers(id)).not.toBe("");
    ac.abort();
    await p;
    const t1 = Date.now();
    while ((await leftovers(id)) !== "" && Date.now() - t1 < 10_000) await new Promise((res) => setTimeout(res, 250));
    expect(await leftovers(id)).toBe("");
    expect(Date.now() - t1).toBeLessThan(10_000);
  }, 300_000);

  it("a folder that is a symlink to outside the data root is refused and no container is started", async () => {
    const id = `rr-link-${process.pid}`;
    const attempt = path.join(root, "videos", id, "attempt-1");
    mkdirSync(path.join(attempt, "render-out"), { recursive: true });
    symlinkSync("/etc", path.join(attempt, "render-in"));
    const { ctx } = setup(`${id}-x`);
    const e = await runner().run(ctx, {
      kind: "thumbnail", name: `aistudio-render-${id}-aaaa1111`, inDir: path.join(attempt, "render-in"), outDir: path.join(attempt, "render-out"),
      config: { timeoutS: 60, cpus: 1, memoryMb: 512, pids: 128 },
    }).catch((x: unknown) => x);
    expect((e as Error).message).toBe("The render service refused the job.");
    expect(await leftovers(id)).toBe("");
  });

  it("info reports Docker and the pinned image; list and remove see only render containers", async () => {
    const r = runner();
    const info = await r.info();
    expect(info.dockerVersion).toMatch(/^\d+\.\d+/);
    expect(info.image.pinned).toBe(true);
    expect(await r.list()).toEqual(expect.any(Array));
    await expect(r.remove("postgres")).rejects.toThrow("not a render container");
  });
});
