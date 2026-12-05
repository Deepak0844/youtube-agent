import { describe, expect, it } from "vitest";
import { badCheck, dockerVersion, ffVersion, okCheck, toolsSummary } from "@/server/core/tool-check";
import { cachedToolChecks, runToolChecks } from "@/server/render/tool-check";

describe("version parsing", () => {
  it("reads the version from the first line of ffmpeg and ffprobe, and refuses anything else", () => {
    expect(ffVersion("ffmpeg version 7.1.1 Copyright (c) 2000-2025 the FFmpeg developers\nbuilt with Apple clang", "ffmpeg")).toBe("7.1.1");
    expect(ffVersion("ffprobe version n6.0-4ubuntu1 Copyright", "ffprobe")).toBe("n6.0-4ubuntu1");
    expect(ffVersion("ffprobe version 7.1", "ffmpeg")).toBeNull();
    expect(ffVersion("command not found", "ffmpeg")).toBeNull();
    expect(ffVersion("", "ffprobe")).toBeNull();
  });
  it("accepts a docker server version and nothing that looks like an error or a path", () => {
    expect(dockerVersion("27.1.0\n")).toBe("27.1.0");
    expect(dockerVersion("29.4.0")).toBe("29.4.0");
    for (const bad of ["", "Cannot connect to the Docker daemon at unix:///x/docker.sock", "/usr/local/bin/docker", "<no value>", "x".repeat(60)]) expect(dockerVersion(bad), bad).toBeNull();
  });
});

describe("summary", () => {
  it("says all ready, or names what needs attention", () => {
    expect(toolsSummary([okCheck("ffmpeg", "v"), okCheck("docker", "v")])).toEqual({ ok: true, line: "All 2 tools are ready." });
    const s = toolsSummary([okCheck("ffmpeg", "v"), badCheck("docker", "x"), badCheck("render_image", "y")]);
    expect(s).toEqual({ ok: false, line: "2 of 3 tools need attention: Docker, Render image." });
  });
  it("a failing check carries a plain fix, a working one carries none", () => {
    expect(badCheck("ffmpeg", "Not found.").fix).toMatch(/brew install ffmpeg/);
    expect(badCheck("render_image", "x").fix).toMatch(/npm run image:mango-render/);
    expect(okCheck("ffmpeg", "version 1").fix).toBeNull();
  });
});

const buf = (s: string) => Buffer.from(s);
type Ex = NonNullable<Parameters<typeof runToolChecks>[0]>["exec"];
/** A scripted exec: answers by command line, or fails. */
const scripted = (answers: Record<string, string | Error>): { ex: Ex; calls: string[] } => {
  const calls: string[] = [];
  const ex: Ex = async (bin, args) => {
    const key = `${bin} ${args.join(" ")}`;
    calls.push(key);
    const a = answers[key];
    if (a === undefined || a instanceof Error) throw a ?? new Error("not scripted");
    return buf(a);
  };
  return { ex, calls };
};
const ALL = {
  "ffmpeg -version": "ffmpeg version 7.1.1 Copyright",
  "ffprobe -version": "ffprobe version 7.1.1 Copyright",
  "docker info --format {{.ServerVersion}}": "27.1.0\n",
  "docker image inspect ytstudio-mango-render:dev --format {{.Id}}": `sha256:${"a".repeat(64)}\n`,
};

describe("runToolChecks", () => {
  it("everything present: ready rows with versions, and where films are drawn", async () => {
    const { ex } = scripted(ALL);
    const r = await runToolChecks({ exec: ex, env: { PATH: "/bin" } });
    expect(r.map((c) => [c.id, c.ok, c.detail])).toEqual([["ffmpeg", true, "version 7.1.1"], ["ffprobe", true, "version 7.1.1"], ["docker", true, "version 27.1.0"], ["render_image", true, "Built and ready."], ["film_drawing", true, "Processor (slower): the render helper is not set up."]]);
  });
  it("a missing tool is one failing row and does not stop the other checks", async () => {
    const { ex } = scripted({ ...ALL, "ffmpeg -version": new Error("ENOENT /usr/secret/path/ffmpeg") });
    const r = await runToolChecks({ exec: ex, env: {} });
    expect(r[0]).toMatchObject({ id: "ffmpeg", ok: false, detail: "Not found." });
    expect(r.slice(1).every((c) => c.ok)).toBe(true);
    expect(JSON.stringify(r)).not.toContain("secret"); // an error's text (paths, hosts) never reaches the page
  });
  it("Docker down: docker fails and the image cannot be checked, without running the image command", async () => {
    const { ex, calls } = scripted({ ...ALL, "docker info --format {{.ServerVersion}}": new Error("Cannot connect") });
    const r = await runToolChecks({ exec: ex, env: {} });
    expect(r.find((c) => c.id === "docker")).toMatchObject({ ok: false, detail: "Not running or not installed." });
    expect(r.find((c) => c.id === "render_image")).toMatchObject({ ok: false, detail: "Cannot be checked until Docker runs." });
    expect(calls.some((c) => c.includes("image inspect"))).toBe(false);
  });
  it("image not built: only the image row fails", async () => {
    const { ex } = scripted({ ...ALL, "docker image inspect ytstudio-mango-render:dev --format {{.Id}}": new Error("No such image") });
    const r = await runToolChecks({ exec: ex, env: {} });
    expect(r.filter((c) => !c.ok).map((c) => [c.id, c.detail])).toEqual([["render_image", "Not built on this computer."]]);
  });
  it("a program that answers with something else is 'found, but did not answer like ffmpeg'", async () => {
    const { ex } = scripted({ ...ALL, "ffprobe -version": "something else entirely" });
    expect((await runToolChecks({ exec: ex, env: {} }))[1]).toMatchObject({ id: "ffprobe", ok: false, detail: "Found, but it did not answer like ffmpeg." });
  });
  it("runs fixed commands only, in a clean environment (no secrets passed on)", async () => {
    const seen: Array<Record<string, string>> = [];
    const ex: Ex = async (_bin, _args, o) => { seen.push(o.env); return buf("ffmpeg version 1"); };
    await runToolChecks({ exec: ex, env: { PATH: "/bin", LANG: "C", DATABASE_URL: "postgres://secret", ELEVENLABS_API_KEY: "k" } });
    for (const env of seen) expect(Object.keys(env).sort()).toEqual(["LANG", "PATH"]);
  });
});

describe("cachedToolChecks", () => {
  it("remembers the answer for a minute and checks again after (with a stub runner, so it never starts a real process)", async () => {
    let t = 1_000_000;
    let runs = 0;
    const stub = async () => [okCheck("ffmpeg", `run ${++runs}`)];
    const first = await cachedToolChecks(() => t, stub);
    expect(first[0]!.detail).toBe("run 1");
    expect(await cachedToolChecks(() => (t += 30_000), stub)).toBe(first); // same object: no new run
    expect(runs).toBe(1);
    const later = await cachedToolChecks(() => (t += 40_000), stub);
    expect(later).not.toBe(first);
    expect(runs).toBe(2);
  });
});

describe("tool checks through the render service", () => {
  const runner = (info: () => Promise<unknown>) => ({ info }) as unknown as import("@/server/providers/renderer/container-runner").ContainerRunner;
  const exec = async (bin: string) => Buffer.from(bin === "ffmpeg" ? "ffmpeg version 7.1.1 Copyright" : "ffprobe version 7.1.1 Copyright");
  const row = (cs: Awaited<ReturnType<typeof runToolChecks>>, id: string) => cs.find((c) => c.id === id)!;
  it("Docker and the render image come from the service, and the local docker is never asked", async () => {
    let dockerAsked = false;
    const ex = async (bin: string) => { if (bin === "docker") dockerAsked = true; return exec(bin); };
    const cs = await runToolChecks({ exec: ex as never, runner: runner(async () => ({ host: { cpus: 2, memoryMb: 3000 }, image: { ref: "sha256:" + "a".repeat(64), pinned: true }, dockerVersion: "27.3.1" })) });
    expect(row(cs, "docker")).toMatchObject({ ok: true, detail: "version 27.3.1 (through the render service)" });
    expect(row(cs, "render_image")).toMatchObject({ ok: true, detail: "Built and ready." });
    expect(row(cs, "ffmpeg").ok).toBe(true);
    expect(dockerAsked).toBe(false);
  });
  it("an image the service cannot resolve is not built; a service without docker is not running docker", async () => {
    const unpinned = await runToolChecks({ exec: exec as never, runner: runner(async () => ({ host: { cpus: 2, memoryMb: 3000 }, image: { ref: "ytstudio-mango-render:dev", pinned: false }, dockerVersion: "27.3.1" })) });
    expect(row(unpinned, "render_image").ok).toBe(false);
    const noDocker = await runToolChecks({ exec: exec as never, runner: runner(async () => ({ host: { cpus: 2, memoryMb: 3000 }, image: { ref: "x", pinned: false }, dockerVersion: null })) });
    expect(row(noDocker, "docker")).toMatchObject({ ok: false, detail: "The render service cannot reach Docker." });
    expect(row(noDocker, "render_image").ok).toBe(false);
  });
  it("a service that is down is a visible failure with a fix that names the service", async () => {
    const cs = await runToolChecks({ exec: exec as never, runner: runner(async () => { throw new Error("not reachable"); }) });
    expect(row(cs, "docker")).toMatchObject({ ok: false, detail: "The render service is not reachable." });
    expect(row(cs, "docker").fix).toMatch(/render-runner/);
    expect(row(cs, "render_image").ok).toBe(false);
  });
});
