import type pg from "pg";
import { canonicalJson, sha256Hex } from "@/server/core/content-hash";
import { uuidv7 } from "@/server/core/ids";
import type { SourceDeps } from "@/server/models/sources";
import { loadLiveSubject, needsSubject, nextSubject, saveSubject } from "@/server/models/subject";
import { pickOffered } from "@/server/models/subject-search";
import { approvalState } from "./approvals";
import { loadFilm } from "./films";
import { inTx, type EnqueueOnly } from "./pipeline";

const LOCKED = "The script is approved, so the subject is fixed.";
export type SubjectRequest = { ok: true } | { ok: false; message: string };

/**
 * The owner's pick on the script step becomes one queued 'subject' run (on demand, off the hash chain). Only for a kit-2
 * Anything in 3D film, before its script is approved, one at a time, and only for an id the app's own fresh search offers:
 * what the browser sends is never trusted.
 */
export async function requestSubject(db: pg.Pool, queue: EnqueueOnly, videoId: string, id: string, words: string, d: { sources: SourceDeps; root: string }): Promise<SubjectRequest> {
  const w = words.trim().slice(0, 120);
  if (!w || !(await pickOffered(w, id, d).catch(() => null))) return { ok: false, message: "That model is no longer offered. Search again." };
  const out = await inTx(db, async (c): Promise<{ ok: false; message: string } | { ok: true; stageRunId: string; hash: string }> => {
    const v = await c.query<{ status: string }>("select status from videos where id = $1 for update", [videoId]);
    if (!v.rows[0]) return { ok: false, message: "That video was not found." };
    if (v.rows[0].status === "cancelled") return { ok: false, message: "This video was cancelled." };
    const film = await loadFilm(c, videoId);
    if (!film || !needsSubject(film)) return { ok: false, message: "This film does not use a subject model." };
    if ((await approvalState(c, videoId, "script")).approved) return { ok: false, message: LOCKED };
    const busy = await c.query("select 1 from stage_runs where video_id = $1 and name = 'subject' and status in ('queued', 'running', 'needs_decision')", [videoId]);
    if (busy.rowCount) return { ok: false, message: "A model is already being prepared." };
    const stageRunId = uuidv7();
    const next = nextSubject(await loadLiveSubject(c, videoId), { do: "try", id, words: w, stageRunId });
    if (typeof next === "string") return { ok: false, message: next };
    const n = await c.query<{ n: string }>("select count(*)::text as n from stage_runs where video_id = $1 and name = 'subject'", [videoId]);
    const hash = sha256Hex(canonicalJson({ stage: "subject", id, n: Number(n.rows[0]!.n) }));
    const ins = await c.query("insert into stage_runs (id, video_id, name, status, input_hash) values ($1, $2, 'subject', 'queued', $3) on conflict do nothing", [stageRunId, videoId, hash]);
    if (!ins.rowCount) return { ok: false, message: "A model is already being prepared." };
    await saveSubject(c, videoId, next);
    return { ok: true, stageRunId, hash };
  });
  if (!out.ok) return out;
  // After the commit. If Redis is down the row stays queued and the reconciler enqueues it.
  await queue.enqueue(out.stageRunId, 0, 0, out.hash).catch(() => undefined);
  return { ok: true };
}

/**
 * The owner confirms the prepared model, chooses Build in code, or goes back to the search. Only before the script is approved,
 * and never while a model is being prepared (its run would then save over the new choice).
 */
export async function changeSubject(db: pg.Pool, videoId: string, a: { do: "confirm" } | { do: "code"; reason: string } | { do: "clear" }): Promise<SubjectRequest> {
  return inTx(db, async (c): Promise<SubjectRequest> => {
    const v = await c.query<{ status: string }>("select status from videos where id = $1 for update", [videoId]);
    if (!v.rows[0]) return { ok: false, message: "That video was not found." };
    const film = await loadFilm(c, videoId);
    if (!film || !needsSubject(film)) return { ok: false, message: "This film does not use a subject model." };
    if ((await approvalState(c, videoId, "script")).approved) return { ok: false, message: LOCKED };
    const cur = await loadLiveSubject(c, videoId);
    if (a.do === "clear" && cur?.status === "trying") return { ok: false, message: "A model is already being prepared." };
    const next = nextSubject(cur, a);
    if (typeof next === "string") return { ok: false, message: next };
    await saveSubject(c, videoId, next);
    return { ok: true };
  });
}
