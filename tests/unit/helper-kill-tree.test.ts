import type { spawn as realSpawn } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { killTree } from "../../helper/render/run";

describe("killTree", () => {
  it("on Windows runs taskkill for the whole tree and does not signal a process group", () => {
    const spawn = vi.fn(() => ({ on: () => undefined, unref: () => undefined }));
    const kill = vi.fn();
    killTree(123, "SIGTERM", { platform: "win32", spawn: spawn as unknown as typeof realSpawn, kill: kill as unknown as typeof process.kill });
    expect(spawn).toHaveBeenCalledWith("taskkill", ["/PID", "123", "/T", "/F"], expect.objectContaining({ stdio: "ignore", windowsHide: true }));
    expect(kill).not.toHaveBeenCalled();
  });
  it("on Mac and Linux signals the process group", () => {
    const kill = vi.fn();
    killTree(123, "SIGKILL", { platform: "linux", kill: kill as unknown as typeof process.kill });
    expect(kill).toHaveBeenCalledWith(-123, "SIGKILL");
  });
  it("never throws when the process is already gone", () => {
    const kill = vi.fn(() => { throw new Error("ESRCH"); });
    expect(() => killTree(1, "SIGTERM", { platform: "darwin", kill: kill as unknown as typeof process.kill })).not.toThrow();
    const spawn = vi.fn(() => { throw new Error("no taskkill"); });
    expect(() => killTree(1, "SIGTERM", { platform: "win32", spawn: spawn as unknown as typeof realSpawn })).not.toThrow();
  });
});
