// The two things a lemo film asks of the worker, as on-demand stages: voicing the session's lines, and bringing in the finished film.
import type pg from "pg";
import { z } from "zod";
import { canonicalJson, sha256Hex } from "@/server/core/content-hash";
import { uuidv7 } from "@/server/core/ids";
import { inTx, type EnqueueOnly } from "./pipeline";
import { youBuildImportRefusal, youBuildVoiceRefusal } from "./you-build";
import { youBuildScriptSchema } from "@/server/core/you-build";

const NAME = /^[A-Za-z0-9_-]{1,40}$/;
export const lemoVoiceRequestSchema = z
  .object({
    lines: z.array(z.object({ id: z.string().regex(NAME), text: z.string().trim().min(1).max(1000), say: z.string().trim().min(1).max(1000).optional() })).min(1).max(80),
    out: z.string().regex(NAME),
  })
  .refine((r) => new Set(r.lines.map((l) => l.id)).size === r.lines.length, "line ids must be unique");
export type LemoVoiceRequest = z.infer<typeof lemoVoiceRequestSchema>;

export type LemoRequested = { ok: true; stageRunId: string } | { ok: false; message: string };

/** Queues one on-demand lemo stage. One run of that stage per video at a time. */
async function requestStage(db: pg.Pool, queue: EnqueueOnly, videoId: string, stage: "lemo_voice" | "lemo_import", request: object, refuse?: (c: pg.PoolClient) => Promise<string | null>): Promise<LemoRequested> {
  const out = await inTx(db, async (c): Promise<LemoRequested & { hash?: string }> => {
    const v = (await c.query<{ status: string; kind: string }>("select status, kind from videos where id = $1 for update", [videoId])).rows[0];
    if (!v || v.kind !== "lemo") return { ok: false, message: "That video was not found." };
    if (v.status === "cancelled") return { ok: false, message: "This video was cancelled." };
    const no = await refuse?.(c);
    if (no) return { ok: false, message: no };
    const busy = await c.query("select 1 from stage_runs where video_id = $1 and name = $2 and status in ('queued', 'running', 'needs_decision')", [videoId, stage]);
    if (busy.rowCount) return { ok: false, message: "That is already running for this film. Wait for it to finish." };
    const n = await c.query<{ n: string }>("select count(*)::text as n from stage_runs where video_id = $1 and name = $2", [videoId, stage]);
    const hash = sha256Hex(canonicalJson({ stage, video: videoId, n: Number(n.rows[0]!.n), request }));
    const id = uuidv7();
    await c.query("insert into stage_runs (id, video_id, name, status, input_hash, result) values ($1, $2, $3, 'queued', $4, $5)", [id, videoId, stage, hash, JSON.stringify({ request })]);
    return { ok: true, stageRunId: id, hash };
  });
  if (!out.ok) return out;
  await queue.enqueue(out.stageRunId, 0, 0, out.hash!).catch(() => undefined); // the row stays queued; the reconciler enqueues it
  return { ok: true, stageRunId: out.stageRunId };
}

export async function requestLemoVoice(db: pg.Pool, queue: EnqueueOnly, videoId: string, raw: unknown): Promise<LemoRequested> {
  const r = lemoVoiceRequestSchema.safeParse(raw);
  if (!r.success) return { ok: false, message: "Lines need unique ids (letters, digits, - and _) with 1-1000 characters of text, at most 80 lines, and a plain folder name." };
  return requestStage(db, queue, videoId, "lemo_voice", r.data, (c) => youBuildVoiceRefusal(c, videoId, r.data.lines));
}

/** What was asked of this run. An automatic retry is a new row without the request, so walk back to the first try. */
export async function requestOfRun(db: pg.Pool, stageRunId: string): Promise<unknown> {
  const r = await db.query<{ request: unknown }>(
    `with recursive chain as (
       select id, retry_of, result from stage_runs where id = $1
       union all
       select s.id, s.retry_of, s.result from stage_runs s join chain c on s.id = c.retry_of
     ) select result->'request' as request from chain where result ? 'request' limit 1`,
    [stageRunId],
  );
  return r.rows[0]?.request ?? null;
}

export type LemoRunState = { status: "running" } | { status: "done"; lines: Array<{ id: string; seconds: number; warning?: string }> } | { status: "failed"; message: string };

/** How the request that began with `runId` is going, following automatic retries. Null = no such run on this video. */
export async function lemoRunState(db: pg.Pool, videoId: string, runId: string): Promise<LemoRunState | null> {
  if (!z.uuid().safeParse(runId).success) return null;
  const r = await db.query<{ status: string; result: { lines?: Array<{ id: string; seconds: number; warning?: string }>; error?: string } | null }>(
    `with recursive chain as (
       select id, status, result, 0 as depth from stage_runs where id = $1 and video_id = $2 and name in ('lemo_voice', 'lemo_import')
       union all
       select s.id, s.status, s.result, c.depth + 1 from stage_runs s join chain c on s.retry_of = c.id
     ) select status, result from chain order by depth desc limit 1`,
    [runId, videoId],
  );
  const row = r.rows[0];
  if (!row) return null;
  if (row.status === "succeeded") return { status: "done", lines: (row.result?.lines ?? []).map(({ id, seconds, warning }) => ({ id, seconds, ...(warning && { warning }) })) };
  if (row.status === "queued" || row.status === "running") return { status: "running" };
  return { status: "failed", message: row.result?.error ?? "The step did not finish. Look at the video's log." };
}

/** The owner says the film is finished: bring out/final.mp4 into the video. Allowed again after more work, until it has been uploaded. */
export async function requestLemoImport(db: pg.Pool, queue: EnqueueOnly, videoId: string): Promise<LemoRequested> {
  return requestStage(db, queue, videoId, "lemo_import", {}, async (c) =>
    (await c.query("select 1 from uploads where video_id = $1 and status <> 'upload_failed' limit 1", [videoId])).rowCount ? "This film has already been uploaded." : youBuildImportRefusal(c, videoId),
  );
}

type Spoken = { id: string; text: string; say?: string; seconds: number };

/**
 * The lines the narration approval shows, from the film's successful voice runs. `say` lists every other spelling the voice was given for
 * the line's present words, because the app cannot tell which take is in the film.
 *
 * You build: the approved script says which lines there are, so only those, in its order. Another film has no such list: a newer run that
 * covers nearly all (80%) of its folder's lines replaces them, so a dropped draft line goes. A smaller run is a retake and removes nothing:
 * showing a line too many is safer than hiding one the film speaks.
 */
export async function spokenLines(db: pg.Pool, videoId: string): Promise<Spoken[]> {
  const [runs, film] = await Promise.all([
    db.query<{ result: { out?: string; lines?: Spoken[] } | null }>("select result from stage_runs where video_id = $1 and name = 'lemo_voice' and status = 'succeeded' order by created_at, id", [videoId]),
    db.query<{ script_approved: unknown }>("select script_approved from lemo_films where video_id = $1", [videoId]),
  ]);
  const heard: Array<Spoken & { folder: string }> = runs.rows.flatMap((r) => (r.result?.lines ?? []).map((l) => ({ ...l, folder: r.result?.out ?? "" })));
  const withSpellings = (latest: Spoken, text: string): Spoken => {
    const says = [...new Set(heard.flatMap((l) => (l.id === latest.id && l.text === text && l.say && l.say !== text ? [l.say] : [])))];
    return { id: latest.id, text, ...(says.length > 0 && { say: says.join(" / ") }), seconds: latest.seconds };
  };

  const approved = youBuildScriptSchema.safeParse(film.rows[0]?.script_approved);
  if (approved.success) {
    return approved.data.lines.flatMap((line) => {
      const latest = heard.findLast((l) => l.id === line.id && l.text === line.text);
      return latest ? [withSpellings(latest, line.text)] : [];
    });
  }

  const current = new Map<string, Spoken & { folder: string }>();
  for (const r of runs.rows) {
    const folder = r.result?.out ?? "";
    const lines = r.result?.lines ?? [];
    const here = [...current.values()].filter((l) => l.folder === folder);
    if (lines.length * 5 >= here.length * 4) for (const old of here) if (!lines.some((l) => l.id === old.id)) current.delete(old.id);
    // A retake in another folder keeps the line where it first was, so a folder of tries never takes lines away from the main one.
    for (const l of lines) current.set(l.id, { ...l, folder: current.get(l.id)?.folder ?? folder });
  }
  return [...current.values()].map((l) => withSpellings(l, l.text));
}
