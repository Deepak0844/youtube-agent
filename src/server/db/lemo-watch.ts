// Hands-off lemo films: what the owner would otherwise do by watching the terminal. Starts a film when the Mac is free, brings it in when
// lemo has finished, and says so when lemo needs them. It approves nothing and never allows more money.
import { lstat } from "node:fs/promises";
import path from "node:path";
import type pg from "pg";
import type { LemoHelper, SessionState } from "@/server/providers/lemo-helper";
import { lemoDir } from "@/server/storage/lemo-folder";
import { recordAudit } from "./audit";
import { noteSession } from "./lemo-films";
import { requestLemoImport } from "./lemo-requests";
import { startLemoSession } from "./lemo-session";
import { youBuildImportRefusal, youBuildView } from "./you-build";
import type { TransitionInput } from "./notify";
import type { EnqueueOnly } from "./pipeline";

/** How long lemo and the film file must be still before the film counts as finished (or as waiting for an answer). */
const QUIET_S = 120;
/** Nothing at all this long after the start: the terminal is probably asking to trust the folder. */
const START_S = 90;
/** A step this long with no news is probably a tool approval waiting in the terminal (lemo's renders are shorter). */
const STUCK_S = 300;

export interface LemoWatch {
  helper: LemoHelper;
  queue: EnqueueOnly;
  appUrl: string;
  send: (e: TransitionInput) => Promise<unknown>;
  now?: () => number;
}

async function finishedNow(videoId: string, s: SessionState, now: number): Promise<boolean> {
  if (s.activity?.state !== "waiting" || s.activity.quietS < QUIET_S || s.startedAt === undefined) return false;
  const file = await lemoDir(videoId).then((d) => lstat(path.join(d, "out", "final.mp4"))).catch(() => null);
  // Made in this run of the session (not the one the owner resumed to change), and no longer being written.
  return !!file?.isFile() && file.mtimeMs > s.startedAt && now - file.mtimeMs >= QUIET_S * 1000;
}

/** For a You build film: which of the two things the stopped session has saved and the owner has not approved yet. */
async function waitingForOk(db: pg.Pool, videoId: string): Promise<{ why: string; key: string } | null> {
  const v = await youBuildView(db, videoId); // all empty for a normal film
  if (v.script && !v.scriptApproved) return { why: "Script ready for your OK.", key: `script.${v.script.sha256}` };
  if (v.scriptApproved && v.still && !v.stillApproved) return { why: "Picture ready for your OK.", key: `still.${v.still.sha256}` };
  return null;
}

const voicing = async (db: pg.Pool, videoId: string): Promise<boolean> =>
  !!(await db.query("select 1 from stage_runs where video_id = $1 and name = 'lemo_voice' and status in ('queued', 'running') limit 1", [videoId])).rowCount;

const needsOwner = (a: NonNullable<SessionState["activity"]>): string | null => {
  if (a.state === "choosing") return "lemo shows a list to choose from. Open the terminal on the film's Session tab.";
  if (a.state === "waiting" && a.quietS >= QUIET_S) return a.lastText.slice(0, 300) || "lemo stopped and is waiting.";
  if (a.state === "starting" && a.quietS >= START_S) return "The session has not started working. Open the terminal on the film's Session tab.";
  if (a.state === "working" && a.quietS >= STUCK_S) return "Nothing has moved for a while. lemo may be asking to approve a tool: open the terminal.";
  return null;
};

export async function watchLemoFilms(db: pg.Pool, w: LemoWatch): Promise<void> {
  const now = (w.now ?? Date.now)();
  const films = (await db.query<{ id: string; imported: boolean }>(
    "select v.id, f.film_sha256 is not null as imported from lemo_films f join videos v on v.id = f.video_id where f.hands_off and v.status in ('active', 'waiting') order by v.created_at, v.id",
  )).rows;
  let started = false;
  for (const { id, imported } of films) {
    const s = await w.helper.state(id);
    if (!s) return; // the helper is not there: nothing to do for any film
    await noteSession(db, id, s);
    const tell = (event: "lemo_needs_you" | "spend_cap_hit", to: string, key: string, detail: string) =>
      w.send({ event, videoId: id, from: "running", to, transitionId: `lemo.${id}.${key}`, detail });
    if (s.status === "none" && !imported && !started) {
      const r = await startLemoSession(db, w.helper, id, { resume: false, appUrl: w.appUrl });
      if (r.ok) {
        started = true;
        await recordAudit(db, "lemo.session_started", { videoId: id });
      } else if (!r.busyWith) {
        // Waiting for the Mac is normal; anything else would otherwise be retried in silence. One notice per reason.
        await tell("lemo_needs_you", "lemo_waiting", `start.${r.message}`, `A lemo film could not start: ${r.message}`);
      }
    } else if (s.status === "running" && s.activity) {
      if (await finishedNow(id, s, now)) {
        // A You build session that skipped a stop: say so and keep the session, so the owner can approve and the film comes in.
        if (await youBuildImportRefusal(db, id)) {
          await tell("lemo_needs_you", "lemo_waiting", `unapproved.${s.sessionId}`, "The film is finished but not approved. Open the Session tab.");
          continue;
        }
        const r = await requestLemoImport(db, w.queue, id);
        if (r.ok) {
          await recordAudit(db, "lemo.film_done", { videoId: id });
          await w.helper.stop(id); // frees the one session slot; Resume continues the same conversation
        }
      } else {
        const a = s.activity;
        let why = needsOwner(a);
        if (why && a.state === "working" && (await voicing(db, id))) why = null; // a slow voice is not stuck
        const ok = why && a.state === "waiting" ? await waitingForOk(db, id) : null;
        if (why) await tell("lemo_needs_you", "lemo_waiting", ok?.key ?? (a.lastId || String(s.startedAt)), ok?.why ?? why);
      }
    } else if (s.status === "capped") {
      await tell("spend_cap_hit", "spend_cap_hit", `cap.${s.sessionId}.${s.costUsd}`, "A lemo film stopped at its rupee limit. Resume it from its Session tab.");
    } else if (s.status === "unpriced") {
      await tell("lemo_needs_you", "lemo_waiting", `unpriced.${s.sessionId}`, `A lemo film was stopped: the app has no price for ${s.unknownModel ?? "a model it used"}, so its rupee limit could not be checked.`);
    } else if (s.status === "exited" && !imported) {
      await tell("lemo_needs_you", "lemo_waiting", `exited.${s.sessionId}`, "The lemo session ended before the film was brought in. Resume it from its Session tab.");
    }
  }
}
