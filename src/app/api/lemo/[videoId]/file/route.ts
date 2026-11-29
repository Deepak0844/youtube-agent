import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { assertAllowedHost } from "@/lib/auth/origin";
import { requireOwnerApi } from "@/lib/auth/require-owner";
import { liveLemoVideo } from "@/server/db/lemo-relay";
import { getPool } from "@/server/db/pool";
import { lemoDir } from "@/server/storage/lemo-folder";

// A picture from the film folder, or the finished film, for the session screen. The folder is written by an agent: only a regular file whose
// real path is exactly the asked one (no link anywhere), with an image name or out/final.mp4, is ever sent.
const TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
const MAX_FINGERPRINTED = 10 * 1024 * 1024; // the You build picture limit
const notFound = () => Response.json({ error: "not_found" }, { status: 404 });

export async function GET(request: Request, ctx: { params: Promise<{ videoId: string }> }) {
  const owner = await requireOwnerApi(request);
  if (owner instanceof Response) return owner;
  const hostErr = assertAllowedHost(request);
  if (hostErr) return hostErr;
  const videoId = await liveLemoVideo(getPool(), (await ctx.params).videoId);
  const rel = new URL(request.url).searchParams.get("path") ?? "";
  const parts = rel.split("/");
  const type = rel === "out/final.mp4" ? "video/mp4" : TYPES[path.extname(rel).toLowerCase()];
  if (!videoId || !type || parts.some((p) => p === "" || p.startsWith(".") || p.includes("\\") || p.includes("\0"))) return notFound();
  try {
    const root = await realpath(await lemoDir(videoId));
    const file = path.join(root, ...parts);
    if ((await realpath(file)) !== file || !(await lstat(file)).isFile()) return notFound();
    const fh = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const size = (await fh.stat()).size;
    // One byte range, enough for a <video> to play and seek.
    const m = /^bytes=(\d{1,15})-(\d{0,15})$/.exec(request.headers.get("range") ?? "");
    const start = m ? Number(m[1]) : 0;
    const end = m && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (m && (start >= size || end < start)) {
      await fh.close();
      return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    }
    // Asked for by fingerprint (the picture the owner is about to approve): exactly those bytes, read once, or nothing.
    const wanted = new URL(request.url).searchParams.get("v");
    if (wanted !== null) {
      const bytes = size <= MAX_FINGERPRINTED ? await fh.readFile() : null;
      await fh.close();
      if (!bytes || createHash("sha256").update(bytes).digest("hex") !== wanted) return notFound();
      return new Response(new Uint8Array(bytes), { headers: { "content-type": type, "x-content-type-options": "nosniff", "cache-control": "no-store" } });
    }
    const headers: Record<string, string> = { "content-type": type, "x-content-type-options": "nosniff", "cache-control": "no-store", "accept-ranges": "bytes", "content-length": String(size === 0 ? 0 : end - start + 1) };
    if (m) headers["content-range"] = `bytes ${start}-${end}/${size}`;
    if (size === 0) {
      await fh.close();
      return new Response(null, { headers });
    }
    return new Response(Readable.toWeb(fh.createReadStream({ start, end })) as ReadableStream, { status: m ? 206 : 200, headers });
  } catch {
    return notFound();
  }
}
