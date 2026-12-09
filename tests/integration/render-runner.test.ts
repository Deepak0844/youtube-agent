import { execFile } from "node:child_process";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dockerDeps } from "../../infra/render-runner/docker";
import { createRunnerServer } from "../../infra/render-runner/server";
import { buildEngineConfig } from "@/server/core/engine-config";
import type { StageContext } from "@/server/core/stage-handler";
import { createHttpRunner } from "@/server/providers/renderer/container-runner";
import { RENDER_IMAGE } from "@/server/render/runner";
import { removeStorageRoot } from "../support/storage";

// The render service for real: real docker and the real render image, through the HTTP client the worker uses. A real film
// render through the service is in mango-render-service.test.ts; timeout and kill on real docker are in render-sandbox.test.ts.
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

function setup(id: string) {
  const attemptDir = path.join(root, "videos", id, "attempt-1");
  mkdirSync(attemptDir, { recursive: true });
  const ctx = {
    stage: { name: "render", videoId: id }, claim: { stageRunId: id, fence: 1 }, config: buildEngineConfig(new Map()), signal: new AbortController().signal, attemptDir,
    log: () => undefined, progress: () => undefined, nextStep: () => 0, paid: async () => { throw new Error("no paid calls"); },
  } as unknown as StageContext;
  return { ctx };
}

describe.skipIf(!ready)("the render service, for real", () => {
  it("a folder that is a symlink to outside the data root is refused and no container is started", async () => {
    const id = `rr-link-${process.pid}`;
    const attempt = path.join(root, "videos", id, "attempt-1");
    mkdirSync(path.join(attempt, "render-out"), { recursive: true });
    symlinkSync("/etc", path.join(attempt, "render-in"));
    const { ctx } = setup(`${id}-x`);
    const e = await runner().run(ctx, {
      kind: "mango-sound", sound: { fps: 30, grain: 0 }, name: `aistudio-render-${id}-aaaa1111`, inDir: path.join(attempt, "render-in"), outDir: path.join(attempt, "render-out"),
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
