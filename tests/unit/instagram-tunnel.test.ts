import { EventEmitter } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { openPublicFile, type SpawnFn } from "@/server/providers/instagram/tunnel";

const dir = mkdtempSync(path.join(tmpdir(), "ig-tunnel-"));
const video = path.join(dir, "v.mp4");
writeFileSync(video, "VIDEOBYTES");

function fakeSpawn(opts: { print?: boolean; register?: boolean; apiLine?: boolean } = {}) {
  const st = { killed: false, args: [] as string[] };
  const spawn: SpawnFn = (_cmd, args) => {
    st.args = args;
    const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => ((st.killed = true), true) });
    if (opts.apiLine) setTimeout(() => proc.stderr.write("ERR failed to request quick Tunnel: Post https://api.trycloudflare.com/tunnel\n"), 1);
    if (opts.print !== false) setTimeout(() => proc.stderr.write("INF |  https://quiet-river-abc.trycloudflare.com  |\n"), 5);
    if (opts.print !== false && opts.register !== false) setTimeout(() => proc.stderr.write("INF Registered tunnel connection connIndex=0\n"), 15);
    return proc;
  };
  return { spawn, st, local: () => st.args[st.args.indexOf("--url") + 1] };
}

describe("openPublicFile", () => {
  it("returns the public address with a long random path, and serves only that file", async () => {
    const f = fakeSpawn();
    const t = await openPublicFile([{ path: video, contentType: "video/mp4" }], { spawn: f.spawn });
    expect(t.urls[0]).toMatch(/^https:\/\/quiet-river-abc\.trycloudflare\.com\/[A-Za-z0-9_-]{43}\/0$/);
    const p = new URL(t.urls[0]!).pathname;
    const ok = await fetch(f.local() + p);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("video/mp4");
    expect(await ok.text()).toBe("VIDEOBYTES");
    expect((await fetch(f.local() + "/other/0")).status).toBe(404);
    expect((await fetch(f.local() + p, { method: "POST" })).status).toBe(405);
    await t.close();
  });
  it("serves byte ranges, as Instagram's downloader may ask for them", async () => {
    const f = fakeSpawn();
    const t = await openPublicFile([{ path: video, contentType: "video/mp4" }], { spawn: f.spawn });
    const u = f.local() + new URL(t.urls[0]!).pathname;
    const part = await fetch(u, { headers: { range: "bytes=2-5" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(await part.text()).toBe("DEOB");
    const tail = await fetch(u, { headers: { range: "bytes=-3" } });
    expect(await tail.text()).toBe("TES");
    expect((await fetch(u, { headers: { range: "bytes=50-" } })).status).toBe(416);
    expect((await fetch(u)).headers.get("accept-ranges")).toBe("bytes");
    await t.close();
  });
  it("close() stops the server and kills the tunnel", async () => {
    const f = fakeSpawn();
    const t = await openPublicFile([{ path: video, contentType: "video/mp4" }], { spawn: f.spawn });
    const local = f.local();
    await t.close();
    expect(f.st.killed).toBe(true);
    await expect(fetch(local + "/x")).rejects.toThrow();
  });
  it("fails plainly and leaves nothing running when no address comes", async () => {
    const f = fakeSpawn({ print: false });
    await expect(openPublicFile([{ path: video, contentType: "video/mp4" }], { spawn: f.spawn, urlTimeoutMs: 50 })).rejects.toThrow("Could not open the public link for Instagram");
    expect(f.st.killed).toBe(true);
    await expect(fetch(f.local() + "/x")).rejects.toThrow();
  });
  it("closes by itself after maxMs", async () => {
    const f = fakeSpawn();
    await openPublicFile([{ path: video, contentType: "video/mp4" }], { spawn: f.spawn, maxMs: 60 });
    await new Promise((r) => setTimeout(r, 120));
    expect(f.st.killed).toBe(true);
  });
  it("binds to 127.0.0.1 only", async () => {
    const f = fakeSpawn();
    const t = await openPublicFile([{ path: video, contentType: "video/mp4" }], { spawn: f.spawn });
    expect(f.local()).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    await t.close();
  });
  it("waits until Cloudflare has registered the tunnel before giving the address", async () => {
    const f = fakeSpawn({ register: false });
    await expect(openPublicFile([{ path: video, contentType: "video/mp4" }], { spawn: f.spawn, urlTimeoutMs: 60 })).rejects.toThrow("Could not open the public link for Instagram");
  });
  it("ignores cloudflared's own api.trycloudflare.com address", async () => {
    const f = fakeSpawn({ apiLine: true });
    const t = await openPublicFile([{ path: video, contentType: "video/mp4" }], { spawn: f.spawn });
    expect(t.urls[0]).toMatch(/^https:\/\/quiet-river-abc\.trycloudflare\.com\//);
    await t.close();
  });
});

