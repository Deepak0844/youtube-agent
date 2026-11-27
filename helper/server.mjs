// The Mac side of the Lemo tab. Listens on this computer only; every request carries the shared secret.
// Run by the LaunchAgent helper/mac/setup.sh installs: node helper/server.mjs <config.json>
import { execFile } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { readSessionCost } from "./cost.mjs";
import { askClaude, recommendStyles } from "./recommend.mjs";
import { claudeEnv, createSessions, Refused } from "./session.mjs";

export const PORT = 4300;
const MAX_BODY = 64 * 1024;
const digest = (s) => createHash("sha256").update(s).digest();

async function readBody(req) {
  let size = 0;
  const parts = [];
  for await (const part of req) {
    size += part.length;
    if (size > MAX_BODY) throw new Refused(413, { error: "too_large" });
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString() || "{}");
  } catch {
    throw new Refused(400, { error: "bad_json" });
  }
}

export function createServer({ sessions, secret, health, recommend = undefined }) {
  const want = digest(`Bearer ${secret}`);
  const reply = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  return http.createServer(async (req, res) => {
    try {
      if (!timingSafeEqual(digest(req.headers.authorization ?? ""), want)) return reply(res, 401, { error: "unauthorized" });
      const parts = new URL(req.url, "http://helper").pathname.split("/").filter(Boolean);
      const [v, what, filmId, action] = parts;
      if (v !== "v1" || parts.length > 4) return reply(res, 404, { error: "not_found" });
      const get = req.method === "GET";
      if (get && what === "health" && !filmId) return reply(res, 200, { ...(await health()), running: sessions.running() });
      if (what === "recommend" && !filmId && !get && recommend) return reply(res, 200, { picks: await recommend(await readBody(req)) });
      if (what !== "sessions") return reply(res, 404, { error: "not_found" });
      if (!filmId) {
        if (get) return reply(res, 404, { error: "not_found" });
        await sessions.start(await readBody(req));
        return reply(res, 201, { ok: true });
      }
      if (get && !action) return reply(res, 200, await sessions.state(filmId));
      if (get && action === "output") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
        res.write(": open\n\n");
        const stop = sessions.subscribe(filmId, (chunk) => res.write(`data: ${chunk.toString("base64")}\n\n`));
        const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
        res.on("close", () => {
          clearInterval(ping);
          stop();
        });
        return;
      }
      if (get) return reply(res, 404, { error: "not_found" });
      const body = await readBody(req);
      if (action === "input") sessions.input(filmId, body.data);
      else if (action === "resize") sessions.resize(filmId, body.cols, body.rows);
      else if (action === "stop") sessions.stop(filmId);
      else if (action === "cap") sessions.setCap(filmId, body.capUsd);
      else return reply(res, 404, { error: "not_found" });
      return reply(res, 200, { ok: true });
    } catch (e) {
      if (e instanceof Refused) return reply(res, e.status, e.body);
      console.error("lemo helper:", e instanceof Error ? e.message : e); // never the request: it can hold the voice token
      return reply(res, 500, { error: "helper_failed" });
    }
  });
}

async function main(configPath) {
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const pty = (await import("node-pty")).default;
  const run = promisify(execFile);
  const out = (cmd, args) => run(cmd, args, { env: { ...process.env, PATH: config.path } }).then((r) => r.stdout.split("\n")[0].trim(), () => null);
  const health = async () => {
    const [claudeVersion, lemoCommit, ffmpeg] = await Promise.all([out(config.claudePath, ["--version"]), out("git", ["-C", config.libDir, "rev-parse", "HEAD"]), out("ffmpeg", ["-version"])]);
    const missingTools = [...(claudeVersion ? [] : ["claude"]), ...(lemoCommit ? [] : ["lemo"]), ...(ffmpeg ? [] : ["ffmpeg"])];
    return { ok: missingTools.length === 0, claudeVersion, lemoCommit, missingTools };
  };
  const sessions = createSessions({ config, spawnPty: (cmd, args, opts) => pty.spawn(cmd, args, opts), readCost: readSessionCost });
  const ask = askClaude(config, claudeEnv(config));
  createServer({ sessions, secret: config.secret, health, recommend: (body) => recommendStyles(body, ask) }).listen(PORT, "127.0.0.1", () => console.log(`lemo helper on 127.0.0.1:${PORT}`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv[2]);
