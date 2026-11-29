// Starting and resuming a film's Claude Code session on the Mac, and what the session screen shows.
import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
import type pg from "pg";
import { NO_HELPER, openingMessage } from "@/server/core/lemo";
import type { HelperResult, LemoHelper, SessionState } from "@/server/providers/lemo-helper";
import { lemoDir, listLemoStyles } from "@/server/storage/lemo-folder";
import { getLemoFilm, issueVoiceToken, noteSession, type LemoFilm } from "./lemo-films";
import { loadInrRate } from "./system-settings";
import { youBuildView, type YouBuildView } from "./you-build";

export const MORE_INR = 300;

/** What the session itself may still spend, in US dollars: the film's rupee limit less what the voice has used. */
const capUsd = (film: LemoFilm, rate: number): number => film.capInr / rate - film.voiceMicroUsd / 1e6;
/** `left` is what the session may still spend. The same test refuses a start and offers more money on the screen. */
const usedUp = (sessionUsd: number | null, left: number): boolean => left <= 0 || (sessionUsd ?? 0) >= left;

/** `more`: the owner allows another ₹300. It is saved only once the session has really started. */
export async function startLemoSession(db: pg.Pool, helper: LemoHelper | null, videoId: string, o: { resume: boolean; appUrl: string; more?: boolean }): Promise<HelperResult> {
  if (!helper) return { ok: false, message: NO_HELPER };
  const v = (await db.query<{ status: string; topic: string; notes: string | null }>("select status, topic, notes from videos where id = $1 and kind = 'lemo'", [videoId])).rows[0];
  const film = v ? await getLemoFilm(db, videoId) : null;
  if (!v || !film) return { ok: false, message: "That film was not found." };
  if (v.status === "cancelled") return { ok: false, message: "This video was cancelled." };
  const before = await helper.state(videoId);
  if (!before) return { ok: false, message: NO_HELPER };
  if (before.status === "running") return { ok: false, message: "The session is already running." };
  // A new session would start the film's spend again at zero.
  if (before.status === "none" && film.sessionId) return { ok: false, message: "This film already had a session, but its record is gone, so its rupee limit cannot be checked." };
  await noteSession(db, videoId, before);
  // A film with a session is always resumed: a second new session would start its cost again at zero.
  if (!o.resume && before.sessionId) return { ok: false, message: "This film already has a session. Resume it." };
  // Unknown is never counted as zero (an older helper or a new model): without a cost the limit cannot be checked.
  if (before.sessionId && before.costUsd === null) {
    const why = before.unknownModel ? `the app has no price for ${before.unknownModel}` : "its cost is unknown";
    return { ok: false, message: `This film cannot be resumed: ${why}, so its rupee limit cannot be checked.` };
  }
  const rate = await loadInrRate(db);
  // Less than the app has already seen means records were lost or replaced: the helper would count from too low.
  if (before.costUsd !== null && film.sessionUsd - before.costUsd > 0.005) {
    return { ok: false, message: `This film's spending record is incomplete (the app has seen ₹${Math.round(film.sessionUsd * rate)} used, the record now shows ₹${Math.round(before.costUsd * rate)}), so its rupee limit cannot be checked.` };
  }
  const capInr = o.more ? raisedCap(film.capInr, (before.costUsd ?? 0) * rate + (film.voiceMicroUsd / 1e6) * rate) : film.capInr;
  const left = capUsd({ ...film, capInr }, rate);
  if (usedUp(before.costUsd, left)) return { ok: false, message: `This film has reached its ₹${film.capInr} limit.` };
  const style = (await listLemoStyles()).find((s) => s.slug === film.style);
  if (!style) return { ok: false, message: "This film's style is not in the installed lemo library." };
  const started = await helper.start({
    filmId: videoId,
    prompt: openingMessage({ topic: v.topic, notes: v.notes, styleName: style.name, choices: film }),
    model: film.model,
    effort: film.effort,
    capUsd: left,
    resume: o.resume,
    voice: { url: `${o.appUrl}/api/lemo/voice`, token: await issueVoiceToken(db, videoId) },
  });
  // Only from the limit this press saw: two presses at once add the money once.
  if (started.ok) await noteSession(db, videoId, await helper.state(videoId));
  if (started.ok && capInr !== film.capInr) await db.query("update lemo_films set cap_inr = $3 where video_id = $1 and cap_inr = $2", [videoId, film.capInr, capInr]);
  return started;
}

/** Another ₹300 on the limit; for a film already further over than that, ₹300 beyond what it has spent, so it can go on. */
const raisedCap = (capInr: number, spentInr: number): number => (capInr + MORE_INR > spentInr ? capInr : Math.ceil(spentInr)) + MORE_INR;

export interface LemoSessionView {
  /** null = the helper cannot be reached */
  state: SessionState | null;
  /** film spend so far in rupees (session at list price plus voice), or null when the session's cost is unknown */
  spentInr: number | null;
  capInr: number;
  /** a session whose spend has reached the limit, however the helper describes its stop (a restarted helper says only "stopped") */
  overLimit: boolean;
  stills: string[];
  /** the two approvals of a You build film; null for a normal film */
  youBuild: YouBuildView | null;
  hasFinal: boolean;
  /** another film holds the one session slot */
  busyWith: string | null;
}

const IMAGE = /\.(png|jpe?g|webp)$/i;
const SKIP = new Set(["node_modules", "frames"]);

/** The newest pictures lemo wrote in the film folder (storyboards, contact sheets, review frames). Links are never followed. */
export async function newestStills(dir: string, limit = 60): Promise<string[]> {
  const found: Array<{ rel: string; at: number }> = [];
  let looked = 0;
  const walk = async (rel: string, depth: number): Promise<void> => {
    for (const e of await readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => [])) {
      if (++looked > 5000 || e.name.startsWith(".")) continue;
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory() && depth < 4 && !SKIP.has(e.name)) await walk(child, depth + 1);
      else if (e.isFile() && IMAGE.test(e.name)) found.push({ rel: child, at: (await lstat(path.join(dir, child)).catch(() => null))?.mtimeMs ?? 0 });
    }
  };
  await walk("", 0);
  return found.sort((a, b) => b.at - a.at).slice(0, limit).map((f) => f.rel);
}

export async function lemoSessionView(db: pg.Pool, helper: LemoHelper | null, videoId: string): Promise<LemoSessionView | null> {
  const film = await getLemoFilm(db, videoId);
  if (!film) return null;
  const [state, health, rate, dir] = await Promise.all([helper?.state(videoId) ?? null, helper?.health() ?? null, loadInrRate(db), lemoDir(videoId).catch(() => null)]);
  const voiceInr = (film.voiceMicroUsd / 1e6) * rate;
  await noteSession(db, videoId, state);
  // The highest cost seen: the helper's figure can fall when records are lost.
  const sessionUsd = !state || state.costUsd === null ? null : Math.max(state.costUsd, film.sessionUsd);
  return {
    state,
    spentInr: sessionUsd === null ? null : sessionUsd * rate + voiceInr,
    capInr: film.capInr,
    overLimit: !!state?.sessionId && sessionUsd !== null && usedUp(sessionUsd, capUsd(film, rate)),
    stills: dir ? await newestStills(dir) : [],
    youBuild: film.videoType === "you_build" ? await youBuildView(db, videoId) : null,
    hasFinal: dir ? ((await lstat(path.join(dir, "out", "final.mp4")).catch(() => null))?.isFile() ?? false) : false,
    busyWith: health?.running && health.running !== videoId ? health.running : null,
  };
}
