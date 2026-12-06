// A short-lived public link so Instagram can fetch a file from this computer (Instagram-login accounts, and covers).
// A local server on 127.0.0.1 serves ONLY the given files, each at a long random path; a Cloudflare quick tunnel
// (no account) makes it reachable. Everything closes on close(), on failure, or by itself after maxMs.
import { spawn as nodeSpawn } from "node:child_process";
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Readable } from "node:stream";
import { randomToken } from "@/server/core/youtube-oauth";
import { TUNNEL_MAX_MS } from "@/server/core/instagram-rules";

export interface TunnelProc { stdout: Readable | null; stderr: Readable | null; kill(): boolean; on(ev: "exit" | "error", fn: () => void): unknown }
export type SpawnFn = (cmd: string, args: string[]) => TunnelProc;
export interface PublicFiles { urls: string[]; close(): Promise<void> }

// The tunnel's own address (never cloudflared's api.trycloudflare.com), and the line that says Cloudflare can serve it.
const URL_RE = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/;
const READY_RE = /Registered tunnel connection/;
export const TUNNEL_FAILED = "Could not open the public link for Instagram";

export async function openPublicFile(
  files: { path: string; contentType: string }[],
  opts: { spawn?: SpawnFn; maxMs?: number; urlTimeoutMs?: number; bin?: string; probe?: (url: string) => Promise<boolean> } = {},
): Promise<PublicFiles> {
  const token = randomToken();
  const routes = new Map(files.map((f, i) => [`/${token}/${i}`, f]));
  const server = createServer((req, res) => {
    const f = routes.get((req.url ?? "").split("?")[0] ?? "");
    if (!f) return void res.writeHead(404).end();
    if (req.method !== "GET" && req.method !== "HEAD") return void res.writeHead(405).end();
    let size: number;
    try {
      size = statSync(f.path).size;
    } catch {
      return void res.writeHead(404).end();
    }
    // Instagram's downloader may fetch in byte ranges; a server that only sends the whole file can end in error 2207077.
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? "").trim());
    let start = 0;
    let end = size - 1;
    if (m && (m[1] || m[2])) {
      start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start > end || start >= size) return void res.writeHead(416, { "content-range": `bytes */${size}` }).end();
    }
    const partial = start !== 0 || end !== size - 1;
    res.writeHead(partial ? 206 : 200, {
      "content-type": f.contentType,
      "content-length": String(end - start + 1),
      "accept-ranges": "bytes",
      ...(partial ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
    });
    if (req.method === "HEAD") return void res.end();
    createReadStream(f.path, { start, end }).on("error", () => res.destroy()).pipe(res);
  });
  await new Promise<void>((ok, bad) => server.once("error", bad).listen(0, "127.0.0.1", ok));
  const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const spawn: SpawnFn = opts.spawn ?? ((cmd, args) => nodeSpawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] }));
  let proc: TunnelProc | null = null;
  let closed = false;
  let timer: NodeJS.Timeout | undefined;
  const close = async () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    try {
      proc?.kill();
    } catch {
      /* already gone */
    }
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  };

  try {
    proc = spawn(opts.bin ?? "cloudflared", ["tunnel", "--url", local, "--no-autoupdate"]);
    const p = proc;
    const base = await new Promise<string>((ok, bad) => {
      const t = setTimeout(() => bad(new Error(TUNNEL_FAILED)), opts.urlTimeoutMs ?? 30_000);
      let url: string | null = null;
      let registered = false;
      // Hand out the address only once Cloudflare has registered the tunnel: before that, Instagram's fetch would fail.
      const look = (chunk: Buffer | string) => {
        const text = String(chunk);
        url ??= URL_RE.exec(text)?.[0] ?? null;
        registered ||= READY_RE.test(text);
        if (url && registered) {
          clearTimeout(t);
          ok(url);
        }
      };
      p.stdout?.on("data", look);
      p.stderr?.on("data", look);
      const fail = () => {
        clearTimeout(t);
        bad(new Error(TUNNEL_FAILED));
      };
      p.on("exit", fail);
      p.on("error", fail); // e.g. cloudflared is not installed
    });
    // "Registered" does not mean the public name resolves yet. Give it a moment, and check if we can, but never fail on our
    // own check: this computer's DNS can cache "no such name" from an early look while Instagram's servers resolve it fine.
    const probe = opts.probe ?? (opts.spawn ? null : async (u: string) => (await fetch(u, { method: "HEAD", signal: AbortSignal.timeout(5_000) })).ok);
    if (probe) {
      await new Promise((r) => setTimeout(r, 5_000));
      const until = Date.now() + 20_000;
      while (Date.now() < until && !(await probe(`${base}/${token}/0`).catch(() => false))) await new Promise((r) => setTimeout(r, 3_000));
    }
    timer = setTimeout(() => void close(), opts.maxMs ?? TUNNEL_MAX_MS);
    timer.unref?.();
    return { urls: files.map((_, i) => `${base}/${token}/${i}`), close };
  } catch {
    await close();
    throw new Error(TUNNEL_FAILED);
  }
}
