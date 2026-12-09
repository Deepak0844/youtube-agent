import type pg from "pg";
import { actorProblem, ACTOR_REASON, type GateActor } from "@/server/core/approvals";
import type { GenreId } from "@/server/core/film-form";
import type { Lang } from "@/server/core/lang";
import type { Locked } from "@/server/db/series-context";
import { capStatus, nextPartNo, seriesSettingsSchema, swapTarget, type CapState, type EpisodeInput, type NewSeriesInput, type SeriesSettings } from "@/server/core/series";
import { recordAudit } from "@/server/db/audit";
import type { FilmPrefill } from "@/server/db/ideas";
import { runsFor, uploadFor, type StripInput } from "@/server/db/queue-data";
import { atomic, toNumber } from "@/server/db/stages";

// Series: planned parts that each become a film when the owner sends the New video form for them. Text is untrusted and was cleaned by
// parseSeriesForm / parseEpisodeList; every query is parameterised. Nothing here approves, publishes or uploads.
// The series spend cap is checked before a part fills that form and shown against the sum of its videos' spend. The pipeline's
// own reservation scopes are per video, day and month (not per series), so the cap does not stop a stage already running.

type Result = { ok: true } | { ok: false; message: string };

export interface PartRow {
  partNo: number;
  title: string;
  oneLine: string;
  format: "short" | "long";
  status: "planned" | "started" | "dropped";
  videoId: string | null;
  videoStatus: string | null;
  strip: StripInput | null;
}
export interface SeriesListRow {
  id: string;
  title: string;
  channelTitle: string;
  language: Lang;
  formats: string;
  partsPlanned: number;
  partsStarted: number;
  capMicroUsd: number | null;
  spentMicroUsd: number;
  cap: { state: CapState; pct: number };
}
export interface SeriesDetail extends SeriesListRow {
  premise: string;
  channelId: string | null;
  settings: SeriesSettings;
  /** Part 1's cast: saved, why it could not be, or neither yet. */
  castSaved: boolean;
  castProblem: string | null;
  parts: PartRow[];
}

const SPENT = `coalesce((select sum(si.actual_micro_usd) from spend_intents si join stage_runs sr on sr.id = si.stage_run_id join videos v on v.id = sr.video_id
                          where v.series_id = s.id and si.status = 'done'), 0)::text`;

type ListDb = { id: string; title: string; channel_title: string | null; language: Lang; formats: string; parts_planned: number; started: string; cap: string | null; spent: string };
const toList = (r: ListDb): SeriesListRow => {
  const cap = r.cap === null ? null : toNumber(r.cap);
  const spent = toNumber(r.spent);
  return { id: r.id, title: r.title, channelTitle: r.channel_title ?? "", language: r.language, formats: r.formats, partsPlanned: r.parts_planned, partsStarted: Number(r.started), capMicroUsd: cap, spentMicroUsd: spent, cap: capStatus(spent, cap) };
};
const LIST_SQL = `select s.id, s.title, c.title as channel_title, s.language, s.formats, s.parts_planned, s.cap_micro_usd::text as cap, ${SPENT} as spent,
                         (select count(*) from series_parts p where p.series_id = s.id and p.status = 'started')::text as started
                    from series s left join youtube_channels c on c.channel_id = s.channel_id`;

export async function listSeries(db: pg.Pool): Promise<SeriesListRow[]> {
  const { rows } = await db.query<ListDb>(`${LIST_SQL} where s.status <> 'archived' order by s.created_at desc, s.id`);
  return rows.map(toList);
}

export async function getSeries(db: pg.Pool, id: string): Promise<SeriesDetail | null> {
  const head = await db.query<ListDb & { premise: string; channel_id: string | null; settings: unknown; cast_saved: boolean; cast_problem: string | null }>(
    `select s.premise, s.channel_id, s.settings, s.cast_saved_at is not null as cast_saved, s.cast_problem, s.id, s.title, c.title as channel_title, s.language, s.formats, s.parts_planned, s.cap_micro_usd::text as cap, ${SPENT} as spent,
            (select count(*) from series_parts p where p.series_id = s.id and p.status = 'started')::text as started
       from series s left join youtube_channels c on c.channel_id = s.channel_id where s.id = $1`,
    [id],
  );
  const h = head.rows[0];
  if (!h) return null;
  const parts = await db.query<{ part_no: number; title: string; one_line: string; format: "short" | "long"; status: PartRow["status"]; video_id: string | null; video_status: string | null }>(
    `select p.part_no, p.title, p.one_line, p.format, p.status, p.video_id, v.status as video_status
       from series_parts p left join videos v on v.id = p.video_id where p.series_id = $1 order by p.part_no`,
    [id],
  );
  const settings = seriesSettingsSchema.safeParse(h.settings);
  return {
    ...toList(h),
    premise: h.premise,
    castSaved: h.cast_saved,
    castProblem: h.cast_problem,
    channelId: h.channel_id,
    settings: settings.success ? settings.data : {},
    parts: await Promise.all(
      parts.rows.map(async (p): Promise<PartRow> => ({
        partNo: p.part_no, title: p.title, oneLine: p.one_line, format: p.format, status: p.status, videoId: p.video_id, videoStatus: p.video_status,
        strip: p.video_id ? { runs: await runsFor(db, p.video_id), openGate: null, upload: await uploadFor(db, p.video_id) } : null,
      })),
    ),
  };
}

export async function createSeries(db: pg.Pool, actor: GateActor, i: NewSeriesInput): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  if (actorProblem(actor)) return { ok: false, message: ACTOR_REASON };
  if (i.channelId && !(await db.query("select 1 from youtube_channels where channel_id = $1", [i.channelId])).rowCount) return { ok: false, message: "That channel is not connected." };
  const { rows } = await db.query<{ id: string }>(
    "insert into series (title, premise, channel_id, language, formats, settings, cap_micro_usd, genre) values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8) returning id",
    [i.title, i.premise, i.channelId, i.language, i.formats, JSON.stringify(i.settings), i.capMicroUsd, i.genre ?? null],
  );
  const id = rows[0]!.id;
  await recordAudit(db, "series.created", { seriesId: id, channelId: i.channelId, formats: i.formats, hasCap: i.capMicroUsd !== null, sessionId: actor.sessionId });
  return { ok: true, id };
}

/** Appends episodes after the highest part number (dropped parts keep theirs). Locks the series row so two adds never share a number. */
export async function planParts(db: pg.Pool, seriesId: string, eps: readonly EpisodeInput[]): Promise<Result> {
  return atomic(db, async (q): Promise<Result> => {
    const s = await q.query<{ formats: string }>("select formats from series where id = $1 for update", [seriesId]);
    if (!s.rows[0]) return { ok: false, message: "That series was not found." };
    const have = await q.query<{ part_no: number }>("select part_no from series_parts where series_id = $1", [seriesId]);
    let no = nextPartNo(have.rows.map((r) => r.part_no));
    const format = s.rows[0].formats === "long" ? "long" : "short";
    for (const e of eps) await q.query("insert into series_parts (series_id, part_no, title, one_line, format) values ($1, $2, $3, $4, $5)", [seriesId, no++, e.title, e.oneLine, format]);
    await q.query("update series set parts_planned = (select count(*) from series_parts where series_id = $1 and status <> 'dropped') where id = $1", [seriesId]);
    return { ok: true };
  });
}

/** A planned part swaps numbers with its planned neighbour; started and dropped parts keep theirs. */
export async function movePart(db: pg.Pool, seriesId: string, partNo: number, dir: "up" | "down"): Promise<Result> {
  return atomic(db, async (q): Promise<Result> => {
    await q.query("select 1 from series where id = $1 for update", [seriesId]);
    const planned = await q.query<{ part_no: number }>("select part_no from series_parts where series_id = $1 and status = 'planned'", [seriesId]);
    const other = swapTarget(planned.rows.map((r) => r.part_no), partNo, dir);
    if (other === null) return { ok: false, message: "That part cannot move that way." };
    // Park one row on a number no part can reach so the primary key never sees two equal numbers.
    await q.query("update series_parts set part_no = 1000000 where series_id = $1 and part_no = $2", [seriesId, partNo]);
    await q.query("update series_parts set part_no = $3 where series_id = $1 and part_no = $2", [seriesId, other, partNo]);
    await q.query("update series_parts set part_no = $2 where series_id = $1 and part_no = 1000000", [seriesId, other]);
    return { ok: true };
  });
}

export async function dropPart(db: pg.Pool, seriesId: string, partNo: number): Promise<Result> {
  const r = await db.query("update series_parts set status = 'dropped' where series_id = $1 and part_no = $2 and status = 'planned'", [seriesId, partNo]);
  if (r.rowCount === 0) return { ok: false, message: "That part is no longer planned." };
  await db.query("update series set parts_planned = (select count(*) from series_parts where series_id = $1 and status <> 'dropped') where id = $1", [seriesId]);
  return { ok: true };
}

/**
 * A started part goes back in the plan, so it can be filmed again. The old video stays, and its cost still counts for the
 * series. Refused while that video is being made. It starts and spends nothing.
 */
export async function redoPart(db: pg.Pool, seriesId: string, partNo: number, sessionId: string): Promise<Result> {
  const r = await db.query(
    `update series_parts p set status = 'planned', video_id = null
      where p.series_id = $1 and p.part_no = $2 and p.status = 'started'
        and not exists (select 1 from videos v where v.id = p.video_id and v.status = 'active')`,
    [seriesId, partNo],
  );
  if (r.rowCount === 0) return { ok: false, message: "That part cannot be redone while its video is being made." };
  await recordAudit(db, "series.part_redo", { seriesId, partNo, sessionId });
  return { ok: true };
}

export interface PartText {
  title: string;
  oneLine: string;
}

const partRef = (seriesId: unknown, partNo: unknown): { id: string; no: number } | null => {
  const no = typeof partNo === "string" && /^[1-9]\d{0,2}$/.test(partNo) ? Number(partNo) : null;
  return no !== null && typeof seriesId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seriesId) ? { id: seriesId, no } : null;
};

/** What "Start this part" fills the New video form with, or null (not a planned short part, or the series is at its cap). It starts nothing. */
export async function partForFilm(db: pg.Pool, seriesId: unknown, partNo: unknown): Promise<(FilmPrefill & { part: PartText; genre: GenreId | null; locked: Locked | null }) | null> {
  const ref = partRef(seriesId, partNo);
  const s = ref ? await getSeries(db, ref.id) : null;
  const part = s?.parts.find((p) => p.partNo === ref!.no);
  if (!s || !part || part.status !== "planned" || part.format !== "short" || s.cap.state === "over") return null;
  // The position among the parts still in the plan: dropped parts keep their numbers, so the number alone can pass the count.
  const at = s.parts.filter((p) => p.status !== "dropped").indexOf(part) + 1;
  const row = (await db.query<{ genre: GenreId | null; locked: Locked | null }>("select genre, locked from series where id = $1", [ref!.id])).rows[0]!;
  const notes = [`Part ${at} of ${s.partsPlanned} of the series "${s.title}".`, s.premise && `Series idea: ${s.premise}`, part.oneLine && `This part: ${part.oneLine}`].filter(Boolean).join("\n");
  return { topic: part.title, notes, channelId: s.channelId, lang: s.language === "ta" ? "ta" : "en", part: { title: part.title, oneLine: part.oneLine }, genre: row.genre, locked: row.locked };
}

/**
 * The form made a film for a part: that part now points at it. Moving parts swaps their numbers, so the part is found by the
 * words the form was opened with; the form's number only settles which of two parts with the same words. Does nothing when
 * no planned part has those words.
 */
export async function markPartFilmed(db: pg.Pool, seriesId: unknown, partNo: unknown, text: { title: unknown; oneLine: unknown }, videoId: string, sessionId: string): Promise<void> {
  const ref = partRef(seriesId, partNo);
  if (!ref || typeof text.title !== "string" || typeof text.oneLine !== "string") return;
  const marked = await atomic(db, async (q) => {
    // The same lock as planning and moving: the number found here cannot change before it is written.
    await q.query("select 1 from series where id = $1 for update", [ref.id]);
    const found = await q.query<{ part_no: number }>(
      "select part_no from series_parts where series_id = $1 and status = 'planned' and title = $2 and one_line = $3 order by (part_no = $4) desc, part_no limit 1",
      [ref.id, text.title, text.oneLine, ref.no],
    );
    const no = found.rows[0]?.part_no;
    if (no === undefined) return null;
    await q.query("update series_parts set status = 'started', video_id = $3 where series_id = $1 and part_no = $2", [ref.id, no, videoId]);
    await q.query("update videos set series_id = $2, part_no = $3 where id = $1", [videoId, ref.id, no]);
    return no;
  });
  if (marked !== null) await recordAudit(db, "series.part_started", { seriesId: ref.id, partNo: marked, videoId, sessionId });
}
