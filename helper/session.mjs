// One interactive Claude Code session at a time, in a pseudo-terminal inside the film's folder. The helper adds nothing to the session
// but the model, effort, session id, the lemo plugin and the opening message: that is what makes it the same as the owner's own chat.
import { randomUUID } from "node:crypto";
import { chmod, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MODELS = ["claude-sonnet-5-5", "claude-opus-5-5"];
export const EFFORTS = ["medium", "high"];
export const FILM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SCROLLBACK = 2 * 1024 * 1024;
const VOICE_SCRIPT = fileURLToPath(new URL("./lemo-voice.cjs", import.meta.url));

export class Refused extends Error {
  constructor(status, body) {
    super(body.error);
    this.status = status;
    this.body = body;
  }
}

export function createSessions({ config, spawnPty, readCost, tickMs = 5000 }) {
  const films = new Map(); // filmId -> the live or last session of this helper run
  let busy = null; // filmId of the one running (or starting) session

  const folderOf = (filmId) => {
    if (!FILM_ID.test(filmId)) throw new Refused(400, { error: "bad_film" });
    return path.join(config.filmsRoot, filmId);
  };
  const saved = async (filmId) => JSON.parse(await readFile(path.join(folderOf(filmId), ".lemo-session.json"), "utf8").catch(() => "null"));
  const live = (filmId) => {
    const s = films.get(filmId);
    if (!s || s.status !== "running") throw new Refused(409, { error: "not_running" });
    return s;
  };

  async function launch(r, folder) {
    const before = await saved(r.filmId);
    if (r.resume && !before) throw new Refused(400, { error: "nothing_to_resume" });
    const sessionId = r.resume ? before.sessionId : randomUUID();
    await mkdir(path.join(folder, "out"), { recursive: true });
    await mkdir(path.join(folder, "fonts"), { recursive: true });
    await writeFile(path.join(folder, ".lemo-session.json"), JSON.stringify({ sessionId, voiceUrl: r.voice.url, voiceToken: r.voice.token }), { mode: 0o600 });
    await chmod(path.join(folder, ".lemo-session.json"), 0o600);
    await copyFile(VOICE_SCRIPT, path.join(folder, "lemo-voice"));
    await chmod(path.join(folder, "lemo-voice"), 0o700);
    await copyFile(config.fontFile, path.join(folder, "fonts", path.basename(config.fontFile)));
    const args = ["--model", r.model, "--effort", r.effort, "--plugin-dir", `${config.libDir}/plugin`, r.resume ? "--resume" : "--session-id", sessionId, ...(r.resume ? [] : [r.prompt])];
    const user = os.userInfo();
    const env = { HOME: os.homedir(), USER: user.username, SHELL: user.shell ?? "/bin/zsh", LANG: "en_US.UTF-8", TERM: "xterm-256color", PATH: config.path, LEMO_OPUSCAR_HOME: config.libDir };
    const pty = spawnPty(config.claudePath, args, { cwd: folder, env, cols: r.cols, rows: r.rows, name: "xterm-256color" });

    const s = { sessionId, pty, status: "running", costUsd: 0, capUsd: r.capUsd, exitCode: undefined, chunks: [], size: 0, listeners: new Set() };
    films.set(r.filmId, s);
    pty.onData((data) => {
      const chunk = Buffer.from(data);
      s.chunks.push(chunk);
      s.size += chunk.length;
      while (s.size > SCROLLBACK && s.chunks.length > 1) s.size -= s.chunks.shift().length;
      for (const send of s.listeners) send(chunk);
    });
    const timer = setInterval(async () => {
      const { usd } = await readCost(config.projectsDir, s.sessionId);
      s.costUsd = usd;
      // An unknown cost never stops a film: the owner sees "cost unknown" and stops it by hand.
      if (usd !== null && usd >= s.capUsd && s.status === "running") {
        s.status = "capped";
        s.pty.kill();
      }
    }, tickMs);
    pty.onExit(({ exitCode }) => {
      clearInterval(timer);
      if (s.status === "running") s.status = "exited";
      s.exitCode = exitCode;
      if (busy === r.filmId) busy = null;
    });
  }

  return {
    running: () => busy,
    async start(r) {
      const folder = folderOf(r.filmId);
      if (!MODELS.includes(r.model) || !EFFORTS.includes(r.effort) || !(r.capUsd > 0) || typeof r.voice?.url !== "string" || typeof r.voice.token !== "string" || (!r.resume && typeof r.prompt !== "string")) throw new Refused(400, { error: "bad_request" });
      if (busy) throw new Refused(409, { error: "busy", filmId: busy });
      busy = r.filmId; // claimed before the first await, so two starts cannot both pass
      try {
        await launch({ cols: 120, rows: 32, ...r }, folder);
      } catch (e) {
        busy = null;
        throw e;
      }
    },
    async state(filmId) {
      const s = films.get(filmId);
      if (s) return { status: s.status, costUsd: s.costUsd, sessionId: s.sessionId, ...(s.exitCode === undefined ? {} : { exitCode: s.exitCode }) };
      const file = await saved(filmId);
      if (!file) return { status: "none", costUsd: 0, sessionId: null };
      return { status: "stopped", costUsd: (await readCost(config.projectsDir, file.sessionId)).usd, sessionId: file.sessionId };
    },
    /** Replays what the screen has shown, then streams. Returns the unsubscribe; a client going away never stops the session. */
    subscribe(filmId, send) {
      folderOf(filmId);
      const s = films.get(filmId);
      if (!s) return () => {};
      if (s.chunks.length) send(Buffer.concat(s.chunks));
      s.listeners.add(send);
      return () => s.listeners.delete(send);
    },
    input: (filmId, data) => {
      if (typeof data !== "string") throw new Refused(400, { error: "bad_request" });
      live(filmId).pty.write(data);
    },
    resize: (filmId, cols, rows) => {
      if (![cols, rows].every((n) => Number.isInteger(n) && n > 0 && n < 1000)) throw new Refused(400, { error: "bad_request" });
      live(filmId).pty.resize(cols, rows);
    },
    stop(filmId) {
      const s = live(filmId);
      s.status = "stopped";
      s.pty.kill();
    },
    setCap(filmId, capUsd) {
      if (!(capUsd >= 0)) throw new Refused(400, { error: "bad_request" });
      const s = films.get(filmId);
      if (s) s.capUsd = capUsd;
    },
  };
}
