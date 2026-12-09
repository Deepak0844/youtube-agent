import { describe, expect, it } from "vitest";
import { SETTINGS } from "@/server/core/settings-registry";
import { MAX_OUTPUT_BYTES, mountRootProblem, mountable, renderArgs, renderJobSchema, renderPlan, RENDER_KINDS, type RenderJob } from "@/server/render/render-job";

// A job is the only thing the worker hands to whoever starts the container.
const IMAGE = "sha256:" + "a".repeat(64);
const HOST = { cpus: 4, memoryMb: 8192 };
const CONFIG = { timeoutS: 600, cpus: 2, memoryMb: 3000, pids: 512 };
const at = { host: HOST, imageRef: IMAGE, inDir: "/data/videos/v1/attempt-1/render-in", outDir: "/data/videos/v1/attempt-1/render-out" };
const job = (over: Partial<RenderJob> = {}): RenderJob => ({
  kind: "mango-sound", sound: { fps: 30, grain: 0 }, name: "aistudio-render-run1-abcd1234", inDir: "videos/v1/attempt-1/render-in", outDir: "videos/v1/attempt-1/render-out", worker: "w-1", config: CONFIG, ...over,
});
const base = { name: "aistudio-render-run1-abcd1234", host: HOST, imageRef: IMAGE, workerId: "w-1", inDir: at.inDir, outDir: at.outDir };

describe("renderPlan", () => {
  it("sound: capped at 1800 s and 256 KiB of output", () => {
    const p = renderPlan(job({ config: { ...CONFIG, timeoutS: 3600 } }), at);
    expect(p.args).toEqual(renderArgs({ ...base, limits: { cpus: 2, memoryMb: 3000, pids: 512 }, command: { entrypoint: "sh", args: ["/opt/mango/sound.sh", "30", "0"], extra: ["--ulimit", `fsize=${1024 ** 3}:${1024 ** 3}`, "--ulimit", "core=0:0"] } }));
    expect(p.timeoutMs).toBe(1_800_000);
    expect(p.maxOutputBytes).toBe(MAX_OUTPUT_BYTES);
    expect(MAX_OUTPUT_BYTES).toBe(256 * 1024);
    expect(renderPlan(job({ config: { ...CONFIG, timeoutS: 120 } }), at).timeoutMs).toBe(120_000);
  });
  it("passes the host-path rewrite through only when the caller gives it, and never mounts a kit", () => {
    expect(renderPlan(job(), at).args).toContain("type=bind,source=/data/videos/v1/attempt-1/render-in,target=/in,readonly");
    const moved = renderPlan(job(), { ...at, hostPath: (p) => p.replace("/data", "/host") }).args;
    expect(moved).toContain("type=bind,source=/host/videos/v1/attempt-1/render-in,target=/in,readonly");
    expect(moved.some((a) => a.includes("/opt/render/kit"))).toBe(false);
  });
  it("covers every kind and nothing else", () => {
    expect([...RENDER_KINDS]).toEqual(["mango-sound", "mango-render", "mango-animi"]);
  });
});

describe("renderJobSchema", () => {
  const ok = (over: Record<string, unknown> = {}) => renderJobSchema.safeParse({ ...job(), ...over });
  it("accepts a normal job of every kind", () => {
    for (const kind of RENDER_KINDS) expect(ok({ kind, sound: kind === "mango-sound" ? { fps: 24, grain: 0 } : undefined, ...(kind === "mango-render" && { film: { size: "1080x1920", job: { kind: "events" } } }), ...(kind === "mango-animi" && { animi: { tool: "lint" } }) }).success, kind).toBe(true);
  });
  it("name: needs the render prefix and a short safe tail", () => {
    for (const name of ["x", "aistudio-render-", "aistudio-render-a b", "aistudio-render-" + "a".repeat(61), "evil-aistudio-render-a", "aistudio-render-a;rm"]) expect(ok({ name }).success, name).toBe(false);
    expect(ok({ name: "aistudio-render-" + "a".repeat(60) }).success).toBe(true);
  });
  it.each([["../x"], ["/abs"], ["a/../../b"], ["a/./b"], ["a//b"], ["a/b/"], ["a\0b"], ["a:b"], ["a,b"], ["a\nb"], [""], ["a".repeat(201)], ["."], [".."]])("folder %j is refused", (p) => {
    expect(ok({ inDir: p }).success).toBe(false);
    expect(ok({ outDir: p }).success).toBe(false);
  });
  it("folder: a 200-character relative path is fine", () => {
    expect(ok({ inDir: "a".repeat(200) }).success).toBe(true);
  });
  it("limits: ceilings and non-numbers", () => {
    const c = (o: Record<string, number>) => ({ ...CONFIG, ...o });
    expect(ok({ config: c({ cpus: 65 }) }).success).toBe(false);
    expect(ok({ config: c({ memoryMb: 65537 }) }).success).toBe(false);
    expect(ok({ config: c({ pids: 4097 }) }).success).toBe(false);
    expect(ok({ config: c({ timeoutS: 7201 }) }).success).toBe(false);
    expect(ok({ config: c({ cpus: 0 }) }).success).toBe(false);
    expect(ok({ config: c({ cpus: Number.NaN }) }).success).toBe(false);
    expect(ok({ config: c({ cpus: 64, memoryMb: 65536, pids: 4096, timeoutS: 7200 }) }).success).toBe(true);
  });
  it("rejects unknown fields (no flags, image or mounts can ride along)", () => {
    for (const extra of [{ image: "evil" }, { args: ["--privileged"] }, { mounts: ["/:/host"] }, { kitDir: "/x" }, { extra: ["--net=host"] }]) expect(ok(extra).success, JSON.stringify(extra)).toBe(false);
  });
  it("worker label: same pattern as today", () => {
    expect(ok({ worker: "w-1.a_b" }).success).toBe(true);
    expect(ok({ worker: "w 1" }).success).toBe(false);
    expect(ok({ worker: "a".repeat(65) }).success).toBe(false);
  });
});

describe("the schema ceilings never reject what the settings page allows", () => {
  // The service refuses a job above its ceilings instead of clamping it, so every setting's own maximum must fit under them.
  it.each([["render.timeout_s", "timeoutS"], ["render.cpus", "cpus"], ["render.memory_mb", "memoryMb"], ["render.pids", "pids"]] as const)("%s", (key, field) => {
    const schema = SETTINGS[key].schema;
    let max = 1;
    while (schema.safeParse(max * 2).success) max *= 2; // the largest power of two it takes
    let hi = max * 2, lo = max;
    while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (schema.safeParse(mid).success) lo = mid; else hi = mid; }
    const config = { ...CONFIG, [field]: lo };
    expect(renderJobSchema.safeParse({ ...job(), config }).success, `${key} max ${lo}`).toBe(true);
  });
});

describe("mountable", () => {
  it("accepts a path with a colon (a --mount source may hold one)", () => {
    expect(mountable("/Users/jane doe/data:x")).toBe("/Users/jane doe/data:x");
  });
  it.each([["/a,b"], ['/a"b'], ["/a\nb"], ["/a\0b"], ["relative"]])("still refuses %j", (p) => {
    expect(() => mountable(p)).toThrow("cannot be mounted safely");
  });
  it("mounts /in read-only and /out writable with --mount, never -v", () => {
    const a = renderPlan(job(), at).args;
    expect(a).toContain("type=bind,source=/data/videos/v1/attempt-1/render-in,target=/in,readonly");
    expect(a).toContain("type=bind,source=/data/videos/v1/attempt-1/render-out,target=/out");
    expect(a).not.toContain("-v");
  });
});

describe("mountRootProblem", () => {
  it.each([["/srv/data"], ["/run/desktop/mnt/host/c/Users/Jane Doe/data"], ["C:/Users/Jane Doe/OneDrive (Work)/data"], ["//c/Users/x"], ["/host_mnt/c/Users/x"]])("accepts %j", (p) => {
    expect(mountRootProblem(p)).toBeNull();
  });
  it.each([["C:\\Users\\x"], ["relative"], ["/a,b"], ['/a"b'], ["/a\nb"], ["/a/../b"], ["/a/"], ["C:/a/../b"], ["C:"], [""]])("refuses %j with a sentence", (p) => {
    expect(mountRootProblem(p)).toMatch(/\w+ \w+/);
  });
});

describe("a job's folders may not hold a double quote", () => {
  it.each([['videos/a"b/in'], ['videos/v1/a",target=/etc,"']])("refuses %j (it would break the --mount field)", (p) => {
    expect(renderJobSchema.safeParse(job({ inDir: p })).success).toBe(false);
    expect(renderJobSchema.safeParse(job({ outDir: p })).success).toBe(false);
  });
});
