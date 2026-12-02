import { lstat, readdir, realpath } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { z } from "zod";
import { blenderRequestSchema, type BlenderJob, type BlenderRequest } from "../../src/server/mango/blender-jobs";
import type { JobEnd } from "../blender/jobs";
import type { BlenderStatus } from "../blender/status";
import { authorized, readBody } from "../../infra/render-runner/checks";
import { mangoRequestSchema, progressOf, toolRun, type MangoRequest } from "../../src/server/mango/jobs";

// SECURITY CONTROL: the render helper, the one part that runs on the computer itself. It takes a film id and one of a few
// fixed jobs (never a path or a command), needs the token on every request, runs one job at a time, and refuses a film
// folder that holds a symlink (the tools write into it). The drawing page is locked by the kit (page lock patch).

export interface Health {
  gpu: "gpu" | "cpu";
  renderer: string;
  missing: string[];
}
export interface HelperDeps {
  token: string;
  /** The studio's data folder on this computer: films are `<root>/videos/<id>/mango`. */
  root: string;
  kitDir: string;
  run(args: string[], o: { signal: AbortSignal; timeoutMs: number; onLine(line: string): void }): Promise<{ code: number | null; timedOut: boolean }>;
  health(): Promise<Health>;
  heartbeatMs?: number;
  /** 3D films (macOS only). Absent: this helper draws none. */
  blender?: {
    status(): BlenderStatus;
    run(filmDir: string, job: BlenderJob, o: { signal: AbortSignal; onLine(line: string): void; size?: BlenderRequest["size"] }): Promise<JobEnd>;
  };
}

const NO_BLENDER: BlenderStatus = { ok: false, version: "", reason: "this helper draws no 3D films" };
const requestSchema = z.union([mangoRequestSchema, blenderRequestSchema]);
const isBlender = (r: MangoRequest | BlenderRequest): r is BlenderRequest => r.job.kind.startsWith("b_");

const NOT_ALLOWED = "film folder not allowed";
/** A drawing page can print without end; the app logs every line it gets. */
const MAX_LINES = 500;

async function noLinks(dir: string, left = { files: 20_000 }): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isSymbolicLink() || --left.files < 0) throw new Error(NOT_ALLOWED);
    if (e.isDirectory()) await noLinks(path.join(dir, e.name), left);
  }
}

/** The film folder of a video: a real folder exactly where it should be, holding no symlink anywhere. */
async function filmFolder(root: string, videoId: string): Promise<string> {
  const dir = path.join(await realpath(root), "videos", videoId, "mango");
  if ((await realpath(dir)) !== dir || !(await lstat(dir)).isDirectory()) throw new Error(NOT_ALLOWED);
  await noLinks(dir);
  return dir;
}

export function createHelper(deps: HelperDeps): http.Server {
  let tail: Promise<unknown> = Promise.resolve(); // one job at a time: Chrome takes the whole graphics chip

  const send = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...(status >= 300 && { connection: "close" }) });
    res.end(JSON.stringify(body));
  };

  async function job(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    let request: MangoRequest | BlenderRequest;
    try {
      request = requestSchema.parse(JSON.parse((await readBody(req)).toString("utf8")));
      await filmFolder(deps.root, request.videoId);
    } catch {
      return send(res, 400, { error: "invalid job" });
    }
    const ac = new AbortController();
    let finished = false;
    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
    res.flushHeaders();
    const beat = setInterval(() => { if (!res.writableEnded) res.write("\n"); }, deps.heartbeatMs ?? 30_000);
    res.on("close", () => { clearInterval(beat); if (!finished) ac.abort(); });
    const write = (o: unknown) => { if (!res.writableEnded && !ac.signal.aborted) res.write(`${JSON.stringify(o)}\n`); };
    const turn = tail.then(async () => {
      if (ac.signal.aborted) return;
      let end: { code: number | null; timedOut: boolean; error?: string };
      try {
        const dir = await filmFolder(deps.root, request.videoId); // again: the folder may have changed while the job waited
        const seen = new Map<string, [number, number]>();
        let lines = 0;
        const onLine = (line: string) => {
          const pct = request.job.kind === "video" ? progressOf(line, seen) : null;
          if (pct !== null) write({ t: "progress", pct });
          else if (++lines <= MAX_LINES) write({ t: "line", s: line.slice(0, 2000) });
          else if (lines === MAX_LINES + 1) write({ t: "line", s: "(more lines are not shown)" });
        };
        if (isBlender(request)) {
          // Never anywhere else: without a passed self-test a 3D job is refused, not run some other way.
          const status = deps.blender?.status() ?? NO_BLENDER;
          end = deps.blender && status.ok
            ? await deps.blender.run(dir, request.job, { signal: ac.signal, onLine, size: request.size as BlenderRequest["size"] })
            : { code: null, timedOut: false, error: `3D is not available: ${status.reason}.` };
        } else {
          const { args, timeoutMs } = toolRun(deps.kitDir, dir, dir, request);
          end = await deps.run(args, { signal: ac.signal, timeoutMs, onLine });
        }
      } catch {
        end = { code: null, timedOut: false, error: "The render helper could not run the job." };
      }
      write({ t: "end", ...end });
      finished = true;
      clearInterval(beat);
      if (!res.writableEnded) res.end();
    });
    tail = turn.catch(() => undefined);
    await turn;
  }

  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        if (!authorized(req.headers.authorization, deps.token)) return send(res, 401, { error: "unauthorized" }); // before anything is read
        if (req.method === "GET" && req.url === "/v1/health") return send(res, 200, { ...(await deps.health()), blender: deps.blender?.status() ?? NO_BLENDER });
        if (req.method === "POST" && req.url === "/v1/jobs") return await job(req, res);
        return send(res, 404, { error: "not found" });
      } catch {
        if (!res.headersSent) send(res, 503, { error: "unavailable" });
        else res.end();
      }
    })();
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  return server;
}
