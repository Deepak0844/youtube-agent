// One interactive Claude Code session at a time, in a pseudo-terminal inside the film's folder. The helper adds nothing to the session
// but the model, effort, session id, the lemo plugin and the opening message: that is what makes it the same as the owner's own chat.
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readActivity } from "./activity.mjs";

export const MODELS = ["claude-sonnet-5-5", "claude-opus-5-5"];
export const EFFORTS = ["medium", "high"];
/** The only environment a Claude Code run gets from the helper. */
export function claudeEnv(config) {
  const user = os.userInfo();
  return { HOME: os.homedir(), USER: user.username, SHELL: user.shell ?? "/bin/zsh", LANG: "en_US.UTF-8", TERM: "xterm-256color", PATH: config.path, LEMO_OPUSCAR_HOME: config.libDir };
}
export const FILM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SCROLLBACK = 2 * 1024 * 1024;
const VOICE_SCRIPT = fileURLToPath(new URL("./lemo-voice.cjs", import.meta.url));

const DOWN = "\u001b[B";

/** The screen's words with colours, cursor moves and spacing taken out. */
const words = (text) => text.replace(/\u001b\][^\u0007]*\u0007/g, "").replace(/\u001b\[[0-9;?<>]*[a-zA-Z]/g, "").replace(/\s+/g, "");

/**
 * Answers Claude Code's "do you trust this folder?" for a folder the helper has just made itself, so it holds only the helper's own files.
 * It answers that one question about that one folder, at the start only. "No, exit" is highlighted first, so Enter is pressed only when the
 * latest screen shows "Yes" highlighted. Each key waits until the screen has been still: keys sent while it is still being set up are
 * undone. Tool approvals and every other question stay with the owner.
 */
export function trustAnswerer(folder, write, { settleMs = 1200, forMs = 30_000 } = {}) {
  const where = folder.replace(/\s+/g, "");
  const until = Date.now() + forMs;
  let fresh = ""; // output since the last key, so an old picture of the screen is never acted on
  let asked = false;
  let entered = false;
  let keys = 0;
  let done = false;
  let timer;
  const look = () => {
    const text = words(fresh);
    asked ||= text.includes("Quicksafetycheck") && text.includes(where);
    if (!asked) return;
    const yes = text.lastIndexOf("\u276fYes,Itrustthisfolder");
    const no = text.lastIndexOf("\u276fNo,exit");
    if (yes < 0 && no < 0) {
      done = entered; // after Enter, a screen without the question means it was accepted
      return;
    }
    fresh = "";
    entered = yes > no;
    done = ++keys >= 6;
    write(entered ? "\r" : DOWN);
  };
  const answer = (chunk) => {
    if (done) return;
    if (Date.now() > until || fresh.length > 50_000) {
      done = true;
      return;
    }
    fresh += chunk;
    clearTimeout(timer);
    timer = setTimeout(() => !done && look(), settleMs);
    timer.unref?.();
  };
  answer.stop = () => {
    done = true;
    clearTimeout(timer);
  };
  return answer;
}

export class Refused extends Error {
  constructor(status, body) {
    super(body.error);
    this.status = status;
    this.body = body;
  }
}

export function createSessions({ config, spawnPty, readCost, tickMs = 5000, trustSettleMs }) {
  const films = new Map(); // filmId -> the live or last session of this helper run
  let busy = null; // filmId of the one running (or starting) session

  const folderOf = (filmId) => {
    if (!FILM_ID.test(filmId)) throw new Refused(400, { error: "bad_film" });
    return path.join(config.filmsRoot, filmId);
  };
  // The session can edit this file, and its session id becomes a command line argument: only a real id counts (never a flag).
  const saved = async (filmId) => {
    try {
      const file = path.join(folderOf(filmId), ".lemo-session.json");
      if (!(await lstat(file)).isFile()) return null;
      const info = JSON.parse(await readFile(file, "utf8"));
      return FILM_ID.test(info?.sessionId) ? info : null;
    } catch (e) {
      if (e instanceof Refused) throw e;
      return null;
    }
  };
  const live = (filmId) => {
    const s = films.get(filmId);
    if (!s || s.status !== "running") throw new Refused(409, { error: "not_running" });
    return s;
  };

  /** A real folder, whatever the session left under that name (a link would send our writes somewhere else). */
  async function plainDir(dir) {
    if (await lstat(dir).then((s) => !s.isDirectory(), () => false)) await rm(dir, { force: true });
    await mkdir(dir, { recursive: true });
  }

  const hasTalked = async (sessionId) => {
    for (const project of await readdir(config.projectsDir).catch(() => [])) {
      if (await lstat(path.join(config.projectsDir, project, `${sessionId}.jsonl`)).then(() => true, () => false)) return true;
    }
    return false;
  };

  async function launch(r, folder) {
    // A link put where our own files go is removed first and nothing is ever written through one: the session writes this folder.
    const before = await saved(r.filmId);
    if (r.resume && !before) throw new Refused(400, { error: "nothing_to_resume" });
    const sessionId = r.resume ? before.sessionId : randomUUID();
    // A session that ended before it ever talked (at the trust question, say) has no conversation to resume: it starts over.
    const resume = r.resume && (await hasTalked(sessionId));
    if (r.resume && !resume && typeof r.prompt !== "string") throw new Refused(400, { error: "nothing_to_resume" });
    const justMade = !r.resume && (await lstat(folder).then(() => false, () => true));
    await plainDir(folder);
    await plainDir(path.join(folder, "out"));
    await plainDir(path.join(folder, "fonts"));
    const ours = async (name, write) => {
      const file = path.join(folder, name);
      await rm(file, { force: true });
      await write(file);
    };
    await ours(".lemo-session.json", (f) => writeFile(f, JSON.stringify({ sessionId, voiceUrl: r.voice.url, voiceToken: r.voice.token }), { mode: 0o600, flag: "wx" }));
    await ours("lemo-voice", async (f) => writeFile(f, await readFile(VOICE_SCRIPT), { mode: 0o700, flag: "wx" }));
    await ours(path.join("fonts", path.basename(config.fontFile)), (f) => copyFile(config.fontFile, f, constants.COPYFILE_EXCL));
    const args = ["--model", r.model, "--effort", r.effort, "--plugin-dir", `${config.libDir}/plugin`, resume ? "--resume" : "--session-id", sessionId, ...(resume ? [] : [r.prompt])];
    const pty = spawnPty(config.claudePath, args, { cwd: folder, env: claudeEnv(config), cols: r.cols, rows: r.rows, name: "xterm-256color" });

    const s = { sessionId, pty, status: "running", startedAt: Date.now(), costUsd: 0, capUsd: r.capUsd, exitCode: undefined, chunks: [], size: 0, listeners: new Set() };
    films.set(r.filmId, s);
    const trust = justMade ? trustAnswerer(folder, (keys) => pty.write(keys), trustSettleMs ? { settleMs: trustSettleMs } : {}) : null;
    pty.onData((data) => {
      trust?.(String(data));
      const chunk = Buffer.from(data);
      s.chunks.push(chunk);
      s.size += chunk.length;
      while (s.size > SCROLLBACK && s.chunks.length > 1) s.size -= s.chunks.shift().length;
      for (const send of s.listeners) send(chunk);
    });
    const timer = setInterval(async () => {
      const { usd, unknownModel } = await readCost(config.projectsDir, s.sessionId, r.filmId);
      s.costUsd = usd;
      if (unknownModel) s.unknownModel = unknownModel;
      // A cost that cannot be worked out stops the film too: a limit that cannot be checked is no limit.
      if ((usd === null || usd >= s.capUsd) && s.status === "running") {
        s.status = usd === null ? "unpriced" : "capped";
        s.pty.kill();
      }
    }, tickMs);
    pty.onExit(({ exitCode }) => {
      clearInterval(timer);
      trust?.stop();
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
      if (s) {
        // The 5 s check ends with the session: what it used last (or at all, if it ended at once) is read now.
        if (s.status !== "running") {
          const { usd, unknownModel } = await readCost(config.projectsDir, s.sessionId, filmId);
          s.costUsd = usd;
          if (unknownModel) s.unknownModel = unknownModel;
        }
        const live = s.status === "running" ? { startedAt: s.startedAt, activity: await readActivity(config.projectsDir, s.sessionId, s.startedAt) } : {};
        return { status: s.status, costUsd: s.costUsd, sessionId: s.sessionId, ...(s.unknownModel && { unknownModel: s.unknownModel }), ...live, ...(s.exitCode === undefined ? {} : { exitCode: s.exitCode }) };
      }
      const file = await saved(filmId);
      if (!file) return { status: "none", costUsd: 0, sessionId: null };
      const { usd, unknownModel } = await readCost(config.projectsDir, file.sessionId, filmId);
      return { status: "stopped", costUsd: usd, sessionId: file.sessionId, ...(unknownModel && { unknownModel }) };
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
    /** Only ever lowers the running session's limit: more money is given by starting it again. */
    setCap(filmId, capUsd) {
      if (!(capUsd >= 0)) throw new Refused(400, { error: "bad_request" });
      const s = films.get(filmId);
      if (s) s.capUsd = Math.min(s.capUsd, capUsd);
    },
  };
}
