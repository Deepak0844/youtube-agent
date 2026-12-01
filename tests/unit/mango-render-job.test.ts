import { describe, expect, it } from "vitest";
import { imageFor, renderJobSchema, renderLimits, renderPlan, type RenderJob } from "@/server/render/render-job";

const job = (over: Partial<RenderJob> = {}): RenderJob => ({
  kind: "mango-render", name: "ytstudio-render-run1-abcd1234", inDir: "videos/v1/mango", outDir: "videos/v1/a1/draw-out", worker: "w-1",
  config: { timeoutS: 7200, cpus: 2, memoryMb: 3000, pids: 512 }, film: { size: "1080x1920", job: { kind: "video", fps: 24, workers: 2 } }, ...over,
});
const at = { host: { cpus: 4, memoryMb: 8192 }, imageRef: "sha256:" + "a".repeat(64), inDir: "/d/in", outDir: "/d/out" };

describe("the drawing job", () => {
  it("runs the same tool command as the helper, on the read-only film, with every lock", () => {
    const p = renderPlan(job(), at);
    const tail = p.args.slice(p.args.indexOf("--mount"));
    expect(tail).toEqual([
      "--mount", "type=bind,source=/d/in,target=/in,readonly", "--mount", "type=bind,source=/d/out,target=/out", "-w", "/tmp", "--entrypoint", "sh", at.imageRef,
      "-c", 'umask 000; exec node "$@"', "node", "/opt/mango/core/render/video.mjs", "/in", "--size", "1080x1920", "--fps", "24", "--workers", "2", "--out", "/out/video.mp4",
    ]);
    expect(p.args).toEqual(expect.arrayContaining(["--network", "none", "--read-only", "--cap-drop", "ALL", "no-new-privileges", "core=0:0"]));
    expect(p.timeoutMs).toBe(45 * 60_000);
    expect(renderPlan(job({ film: { size: "1920x1080", job: { kind: "events" } } }), at).timeoutMs).toBe(5 * 60_000);
    expect(renderPlan(job({ config: { timeoutS: 5, cpus: 2, memoryMb: 3000, pids: 512 } }), at).timeoutMs).toBe(5_000);
    expect(renderLimits("mango-render", job().config).timeoutMs).toBe(45 * 60_000);
  });
  it("takes only the four jobs", () => {
    expect(renderJobSchema.safeParse(job()).success).toBe(true);
    for (const film of [undefined, { size: "640x480", job: { kind: "events" } }, { size: "1080x1920", job: { kind: "shell" } }, { size: "1080x1920", job: { kind: "events" }, args: [] }]) {
      expect(renderJobSchema.safeParse({ ...job(), film }).success, JSON.stringify(film)).toBe(false);
    }
    expect(renderJobSchema.safeParse(job({ kind: "thumbnail" })).success).toBe(false);
  });
  it("has its own image", () => {
    expect(imageFor("mango-render", {})).toBe("ytstudio-mango-render:dev");
  });
});
