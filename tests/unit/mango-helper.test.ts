import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHelper, type HelperDeps } from "../../helper/render/server";
import { mangoRequestSchema, progressOf, toolRun } from "@/server/mango/jobs";

const TOKEN = "t".repeat(32);
const ID = "01890f3e-1111-7222-8333-123456789abc";
const body = (over: Record<string, unknown> = {}) => ({ videoId: ID, size: "1080x1920", job: { kind: "events" }, ...over });

let root: string;
let server: Server;
let base: string;
let calls: Array<{ args: string[]; signal: AbortSignal; timeoutMs: number }>;
const film = () => path.join(root, "videos", ID, "mango");
async function start(run?: HelperDeps["run"], blender?: HelperDeps["blender"]) {
  server = createHelper({
    token: TOKEN, root, kitDir: "/kit",
    run: async (args, o) => { calls.push({ args, signal: o.signal, timeoutMs: o.timeoutMs }); return run ? run(args, o) : { code: 0, timedOut: false }; },
    health: async () => ({ gpu: "gpu", renderer: "Apple M3", missing: [] }),
    ...(blender && { blender }),
    heartbeatMs: 20,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "mh-")));
  mkdirSync(film(), { recursive: true });
  writeFileSync(path.join(film(), "index.html"), "x");
  calls = [];
});
afterEach(async () => {
  server?.closeAllConnections();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  rmSync(root, { recursive: true, force: true });
});
const auth = { authorization: `Bearer ${TOKEN}` };
const post = (b: unknown, headers: Record<string, string> = auth, signal?: AbortSignal) => fetch(`${base}/v1/jobs`, { method: "POST", headers, body: JSON.stringify(b), ...(signal && { signal }) });
const events = async (r: Response) => (await r.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);

describe("job shapes", () => {
  it("accepts the four jobs and nothing else", () => {
    for (const job of [{ kind: "stills", times: [0, 1.5] }, { kind: "video", fps: 24, workers: 3 }, { kind: "events" }, { kind: "readcheck" }]) {
      expect(mangoRequestSchema.safeParse(body({ job })).success, job.kind).toBe(true);
    }
    for (const bad of [
      body({ videoId: "../x" }), body({ size: "640x480" }), body({ extra: 1 }), body({ job: { kind: "shell" } }),
      body({ job: { kind: "stills", times: [] } }), body({ job: { kind: "stills", times: Array(25).fill(1) } }), body({ job: { kind: "stills", times: [601] } }),
      body({ job: { kind: "video", fps: 60, workers: 1 } }), body({ job: { kind: "video", fps: 24, workers: 6 } }), body({ job: { kind: "events", args: ["-x"] } }),
    ]) expect(mangoRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
  it("builds the tool command and its time limit", () => {
    expect(toolRun("/kit", "/f", "/f", { size: "1920x1080", job: { kind: "video", fps: 30, workers: 2 } })).toEqual({
      args: ["/kit/core/render/video.mjs", "/f", "--size", "1920x1080", "--fps", "30", "--workers", "2", "--out", "/f/video.mp4"], timeoutMs: 45 * 60_000,
    });
    expect(toolRun("/kit", "/f", "/o", { size: "1080x1920", job: { kind: "stills", times: [0, 1.5] } })).toEqual({
      args: ["/kit/core/render/still.mjs", "/f", "0", "1.5", "--size", "1080x1920", "--out", "/o/stills"], timeoutMs: 5 * 60_000,
    });
    expect(toolRun("/kit", "/f", "/o", { size: "1080x1920", job: { kind: "stills", times: [2], clean: true } }).args).toEqual(
      ["/kit/core/render/still.mjs", "/f", "2", "--size", "1080x1920", "--q", "clean=1", "--out", "/o/stills"],
    );
  });
  it("takes stills without captions only as clean: true", () => {
    const body = (job: unknown) => ({ videoId: "01890f3e-1111-7222-8333-123456789abc", size: "1080x1920", job });
    expect(mangoRequestSchema.safeParse(body({ kind: "stills", times: [1], clean: true })).success).toBe(true);
    expect(mangoRequestSchema.safeParse(body({ kind: "stills", times: [1], clean: "1; rm" })).success).toBe(false);
    expect(mangoRequestSchema.safeParse(body({ kind: "video", fps: 30, workers: 1, clean: true })).success).toBe(false);
  });
  it("turns the video tool's lines into percent", () => {
    const seen = new Map<string, [number, number]>();
    expect(progressOf("w0 0/60  0s", seen)).toBe(0);
    expect(progressOf("w1 0/60  0s", seen)).toBe(0);
    expect(progressOf("w0 60/60  3s", seen)).toBe(50);
    expect(progressOf("done /f/video.mp4 120 frames 6s", seen)).toBe(100);
    expect(progressOf("events 2 dur 3", seen)).toBeNull();
  });
});

describe("render helper", () => {
  it("refuses a missing or wrong token before anything runs", async () => {
    await start();
    expect((await post(body(), {})).status).toBe(401);
    expect((await post(body(), { authorization: "Bearer nope" })).status).toBe(401);
    expect((await fetch(`${base}/v1/health`)).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
  it("refuses a bad job, a missing film and a film folder holding a symlink", async () => {
    await start();
    expect((await post(body({ videoId: "x" }))).status).toBe(400);
    expect((await post(body({ videoId: "01890f3e-1111-7222-8333-000000000000" }))).status).toBe(400);
    symlinkSync("/etc", path.join(film(), "stills"));
    expect((await post(body())).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it("runs the tool and reports progress, lines and the end", async () => {
    await start(async (_, o) => { o.onLine("w0 60/60  1s"); o.onLine("hello"); return { code: 0, timedOut: false }; });
    const res = await events(await post(body({ job: { kind: "video", fps: 24, workers: 1 } })));
    expect(res).toEqual([{ t: "progress", pct: 100 }, { t: "line", s: "hello" }, { t: "end", code: 0, timedOut: false }]);
    expect(calls[0]!.args[0]).toBe("/kit/core/render/video.mjs");
    expect(calls[0]!.args[1]).toBe(film());
  });
  it("passes on only so many lines, so a page cannot flood the logs, and still reports progress and the end", async () => {
    await start(async (_, o) => { for (let i = 0; i < 5000; i++) o.onLine(`[page] spam ${i}`); o.onLine("done /f/video.mp4 72 frames 2s"); return { code: 0, timedOut: false }; });
    const res = await events(await post(body({ job: { kind: "video", fps: 24, workers: 1 } })));
    expect(res.filter((e) => e.t === "line")).toHaveLength(501);
    expect(res.at(-3)).toEqual({ t: "line", s: "(more lines are not shown)" });
    expect(res.slice(-2)).toEqual([{ t: "progress", pct: 100 }, { t: "end", code: 0, timedOut: false }]);
  });
  it("runs one job at a time", async () => {
    let running = 0, most = 0;
    await start(async () => { most = Math.max(most, ++running); await new Promise((r) => setTimeout(r, 60)); running--; return { code: 0, timedOut: false }; });
    await Promise.all([post(body()).then((r) => r.text()), post(body()).then((r) => r.text())]);
    expect(most).toBe(1);
    expect(calls).toHaveLength(2);
  });
  it("tells the tool to stop when the caller goes away", async () => {
    let stopped = false;
    await start((_, o) => new Promise((res) => o.signal.addEventListener("abort", () => { stopped = true; res({ code: null, timedOut: false }); })));
    const ac = new AbortController();
    const res = await post(body(), auth, ac.signal);
    expect(res.status).toBe(200);
    while (calls.length === 0) await new Promise((r) => setTimeout(r, 10));
    ac.abort();
    while (!stopped) await new Promise((r) => setTimeout(r, 10));
    expect(stopped).toBe(true);
  });
  it("answers health", async () => {
    await start();
    expect(await (await fetch(`${base}/v1/health`, { headers: auth })).json()).toEqual({ gpu: "gpu", renderer: "Apple M3", missing: [], blender: { ok: false, version: "", reason: "this helper draws no 3D films" } });
  });
});

describe("3D jobs", () => {
  const three = (job: Record<string, unknown> = { kind: "b_meta" }) => body({ job });
  const fake = (ok: boolean, seen: unknown[] = []): HelperDeps["blender"] => ({
    status: () => ({ ok, version: "5.3.0", reason: ok ? "" : "the sandbox self-test failed" }),
    run: async (dir, job, o) => { seen.push([dir, job]); o.onLine("hello"); return { code: 0, timedOut: false }; },
  });
  it("runs a 3D job on the film's folder, never through the page tools", async () => {
    const seen: unknown[] = [];
    await start(undefined, fake(true, seen));
    expect(await events(await post(three()))).toEqual([{ t: "line", s: "hello" }, { t: "end", code: 0, timedOut: false }]);
    expect(seen).toEqual([[film(), { kind: "b_meta" }]]);
    expect(calls).toEqual([]);
  });
  it("starts nothing when 3D is not available, and says why", async () => {
    const seen: unknown[] = [];
    await start(undefined, fake(false, seen));
    expect((await events(await post(three())))[0]).toMatchObject({ t: "end", error: "3D is not available: the sandbox self-test failed." });
    expect(seen).toEqual([]);
    expect(calls).toEqual([]);
  });
  it("starts nothing on a helper without 3D, and reports 3D in its health", async () => {
    await start();
    expect((await events(await post(three())))[0]).toMatchObject({ t: "end", error: expect.stringMatching(/not available/) });
    const health = await (await fetch(`${base}/v1/health`, { headers: auth })).json();
    expect(health.blender).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });
  it("refuses a 3D job of another shape or size", async () => {
    await start(undefined, fake(true));
    expect((await post(three({ kind: "b_shell" }))).status).toBe(400);
    expect((await post(body({ size: "1920x1080", job: { kind: "b_meta" } }))).status).toBe(400);
  });
});
