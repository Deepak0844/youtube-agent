import { mkdir } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StageContext } from "@/server/core/stage-handler";
import { prepareAttempt } from "@/worker/stages/attempt";

vi.mock("node:fs/promises", async (load) => ({ ...(await load<typeof import("node:fs/promises")>()), mkdir: vi.fn() }));

const id = "00000000-0000-4000-8000-000000000000";

// The mode asked of mkdir, not the mode on disk: Windows has none.
describe("attempt folder mode", () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each([
    ["", 0o700],
    ["http://render-runner:4100", 0o711],
  ])("with RENDER_RUNNER_URL=%j asks for %i", async (url, mode) => {
    vi.stubEnv("RENDER_RUNNER_URL", url);
    await prepareAttempt({ stage: { videoId: id }, claim: { stageRunId: id, fence: 1 } } as unknown as StageContext, path.resolve("root"));
    expect(mkdir).toHaveBeenLastCalledWith(expect.any(String), { recursive: true, mode });
  });
});
