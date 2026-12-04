import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StageContext } from "@/server/core/stage-handler";
import { prepareAttempt } from "@/worker/stages/attempt";

const id = "00000000-0000-4000-8000-000000000000";
const ctx = { stage: { videoId: id }, claim: { stageRunId: id, fence: 1 } } as unknown as StageContext;
const mode = (p: string) => statSync(p).mode & 0o777;

// Windows has no folder modes.
describe.skipIf(process.platform === "win32")("attempt folder mode", () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), "mode-")); });
  afterEach(() => { vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); });

  it("without the render service only the worker's user gets in", async () => {
    vi.stubEnv("RENDER_RUNNER_URL", "");
    expect(mode(await prepareAttempt(ctx, root))).toBe(0o700);
  });

  it("with the render service the group may pass through, others may not, old video folders included", async () => {
    vi.stubEnv("RENDER_RUNNER_URL", "http://render-runner:4100");
    const video = path.join(root, "videos", id);
    mkdirSync(video, { recursive: true, mode: 0o700 }); // made before the render service needed it
    const dir = await prepareAttempt(ctx, root);
    for (const p of [path.join(root, "videos"), video, dir]) expect([mode(p) & 0o010, mode(p) & 0o007], p).toEqual([0o010, 0]);
  });
});
