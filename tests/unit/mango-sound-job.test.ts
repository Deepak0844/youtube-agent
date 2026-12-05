import { describe, expect, it } from "vitest";
import { imageFor, renderJobSchema, renderPlan, type RenderJob } from "@/server/render/render-job";

const job = (over: Partial<RenderJob> = {}): RenderJob => ({
  kind: "mango-sound", name: "aistudio-render-run1-abcd1234", inDir: "videos/v1/a1/sound-in", outDir: "videos/v1/a1/sound-out", worker: "w-1",
  config: { timeoutS: 7200, cpus: 2, memoryMb: 3000, pids: 512 }, sound: { fps: 24, grain: 2 }, ...over,
});
const at = { host: { cpus: 4, memoryMb: 8192 }, imageRef: "sha256:" + "a".repeat(64), inDir: "/d/in", outDir: "/d/out" };

describe("the sound job", () => {
  it("runs the fixed sound script under every lock, with file size and core limits, at most 30 minutes", () => {
    const p = renderPlan(job(), at);
    expect(p.args).toEqual([
      "run", "--rm", "--name", "aistudio-render-run1-abcd1234",
      "--pull=never", "--network", "none", "--read-only", "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=1g,mode=1777", "--shm-size=256m",
      "--user", "10001:10001", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
      "--pids-limit", "512", "--memory", "3000m", "--memory-swap", "3000m", "--cpus", "2",
      "--ulimit", `fsize=${1024 ** 3}:${1024 ** 3}`, "--ulimit", "core=0:0",
      "--log-driver", "none", "--label", "aistudio.job=aistudio-render-run1-abcd1234", "--label", "aistudio.worker=w-1",
      "--mount", "type=bind,source=/d/in,target=/in,readonly", "--mount", "type=bind,source=/d/out,target=/out", "-w", "/tmp", "--entrypoint", "sh", at.imageRef, "/opt/mango/sound.sh", "24", "2",
    ]);
    expect(p.timeoutMs).toBe(30 * 60_000);
  });
  it("never mounts a kit folder over its tools", () => {
    expect(renderPlan(job(), { ...at, kitDir: "/repo/remotion/kit" }).args.join(" ")).not.toContain("/repo/remotion/kit");
  });
  it("needs its settings and takes no others", () => {
    expect(renderJobSchema.safeParse(job()).success).toBe(true);
    for (const sound of [undefined, { fps: 60, grain: 2 }, { fps: 24, grain: 9 }, { fps: 24, grain: 0, cmd: "x" }]) {
      expect(renderJobSchema.safeParse({ ...job(), sound }).success, JSON.stringify(sound)).toBe(false);
    }
    expect(renderJobSchema.safeParse(job({ kind: "thumbnail" })).success).toBe(false); // sound settings belong to the sound job only
  });
  it("has its own image, chosen by the one who runs it", () => {
    expect(imageFor("thumbnail", {})).toBe("aistudio-render:dev");
    expect(imageFor("mango-sound", {})).toBe("aistudio-mango-sound:dev");
    expect(imageFor("mango-sound", { MANGO_SOUND_IMAGE: "reg.example/s:1" })).toBe("reg.example/s:1");
    expect(() => imageFor("mango-sound", { MANGO_SOUND_IMAGE: "--privileged" })).toThrow();
  });
});
