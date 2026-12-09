import type pg from "pg";
import type { GateActor } from "@/server/core/approvals";
import { cleanText, findSimilar, type IdeaInput } from "@/server/core/ideas";
import { channelLang, typeRules, type IdeaExtra, type IdeaFormat, type IdeaTag } from "@/server/core/idea-research";
import type { Evidence, ScoreParts } from "@/server/core/idea-score";
import type { Lang } from "@/server/core/lang";
import { SERIES_LIMITS } from "@/server/core/series";
import { recordAudit } from "@/server/db/audit";
import { createSeries, planParts } from "@/server/db/series";
import type { Db } from "@/server/db/stages";

// The idea backlog. Text is untrusted and was cleaned by parseIdeaForm; every query is parameterised.
// An idea only fills the New video form in; nothing here starts a video.

export interface IdeaRow {
  id: string;
  topic: string;
  hook: string;
  why: string;
  sources: string[];
  score: number;
  status: string;
  videoId: string | null;
  /** The channel the idea is for (null = none), its title, and its narration language. */
  channelId: string | null;
  channelTitle: string;
  language: Lang;
  createdAt: Date;
  tag: IdeaTag | null;
  format: IdeaFormat;
  extra: IdeaExtra;
  seriesId: string | null;
  /** 0..100 from the evidence; null = never proven, or the proof expired. */
  proofScore: number | null;
  parts: ScoreParts | null;
  proofExpired: boolean;
  evidence: IdeaEvidence[];
}
export interface IdeaEvidence { n: number; kind: "video" | "web"; url: string; title: string; views: number | null; subs: number | null; ageDays: number | null }

type Result = { ok: true } | { ok: false; message: string };

export async function listIdeas(db: pg.Pool): Promise<IdeaRow[]> {
  const { rows } = await db.query<Pick<IdeaRow, "id" | "topic" | "hook" | "why" | "sources" | "status" | "tag" | "evidence" | "format" | "extra"> & { series_id: string | null } & { created_at: Date; video_id: string | null; score: string; channel_id: string | null; title: string | null; lang: string | null; proof_score: number | null; score_parts: ScoreParts | null; proof_expired: boolean }>(
    `select i.id, i.topic, i.hook, i.why, i.sources, i.score, i.status, i.video_id, i.channel_id, i.created_at, c.title, c.default_language as lang,
            i.tag, i.format, i.extra, i.series_id, i.proof_score, i.score_parts, i.proof_expired,
            coalesce((select jsonb_agg(jsonb_build_object('n', e.n, 'kind', e.kind, 'url', e.url, 'title', e.title, 'views', e.views, 'subs', e.subs, 'ageDays', e.age_days) order by e.views desc nulls last, e.n) from idea_evidence e where e.idea_id = i.id), '[]'::jsonb) as evidence
       from ideas i left join youtube_channels c on c.channel_id = i.channel_id
      where i.status <> 'dismissed' order by (i.status = 'proposed') desc, i.proof_score desc nulls last, (i.created_at at time zone 'Asia/Kolkata')::date desc, i.score desc, i.created_at`,
  );
  return rows.map(({ video_id, score, channel_id, title, lang, created_at, proof_score, score_parts, proof_expired, series_id, ...r }) => ({
    seriesId: series_id,
    ...r, createdAt: created_at, score: Number(score), videoId: video_id, channelId: channel_id, channelTitle: title ?? "", language: channelLang(lang), proofScore: proof_score, parts: score_parts, proofExpired: proof_expired,
  }));
}

export async function saveIdeaProof(db: Db, ideaId: string, p: { tag: IdeaTag; parts: ScoreParts; proofScore: number; evidence: readonly Evidence[]; format?: IdeaFormat; extra?: IdeaExtra }): Promise<void> {
  await db.query("update ideas set tag = $2, score_parts = $3::jsonb, proof_score = $4, format = $5, extra = $6::jsonb, proof_expired = false, updated_at = now() where id = $1", [ideaId, p.tag, JSON.stringify(p.parts), p.proofScore, p.format ?? "explainer", JSON.stringify(p.extra ?? {})]);
  for (const e of p.evidence) {
    await db.query(
      "insert into idea_evidence (idea_id, n, kind, url, title, views, subs, age_days) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing",
      [ideaId, e.n, e.kind, e.url, e.title.slice(0, 300), e.kind === "video" ? e.views : null, e.kind === "video" ? e.subs : null, e.ageDays],
    );
  }
}

/** The channel type: 'auto' (found by research) never overwrites the owner's choice. */
export async function setChannelType(db: pg.Pool, rowId: string, type: string, by: "auto" | "owner", sessionId: string | null): Promise<boolean> {
  const t = cleanText(type.replace(/[<>]/g, ""), 40);
  if (!t) return false;
  const r = await db.query("update youtube_channels set channel_type = $2, channel_type_by = $3 where id = $1 and ($3 = 'owner' or channel_type_by = 'auto')", [rowId, t, by]);
  if (!r.rowCount) return false;
  await recordAudit(db, "ideas.channel_type", { channelRow: rowId, by, sessionId });
  return true;
}

/** Dismisses every waiting idea that never had proof (the ones made before research gathered any). */
export async function dismissUnproven(db: pg.Pool, actor: GateActor): Promise<number> {
  const r = await db.query("update ideas set status = 'dismissed', updated_at = now() where status = 'proposed' and proof_score is null and not proof_expired");
  const n = r.rowCount ?? 0;
  if (n) await recordAudit(db, "idea.dismissed_unproven", { count: n, sessionId: actor.sessionId });
  return n;
}

/** Connected channels for the Ideas page, with the type research uses. */
export async function ideaChannels(db: pg.Pool): Promise<Array<{ id: string; channelId: string; title: string; language: string; type: string }>> {
  const { rows } = await db.query<{ id: string; channel_id: string; title: string; default_language: string; channel_type: string }>("select id, channel_id, title, default_language, channel_type from youtube_channels where status = 'connected' order by created_at, id");
  return rows.map((r) => ({ id: r.id, channelId: r.channel_id, title: r.title, language: r.default_language, type: r.channel_type }));
}

export async function lastResearchAt(db: pg.Pool, channelId: string | null): Promise<Date | null> {
  const { rows } = await db.query<{ at: Date | null }>("select max(at) as at from audit_log where event = 'ideas.researched' and ($1::text is null or detail->>'channelId' = $1)", [channelId]);
  return rows[0]?.at ?? null;
}

/** Connected channels, for the channel selects. */
export async function connectedChannelOptions(db: pg.Pool): Promise<Array<{ channelId: string; title: string; language: string }>> {
  const { rows } = await db.query<{ channel_id: string; title: string; default_language: string }>("select channel_id, title, default_language from youtube_channels where status = 'connected' order by created_at, id");
  // The channel's language setting is free text (en, en-US, ta-IN ...): only the part before the dash says the language.
  return rows.map((r) => ({ channelId: r.channel_id, title: r.title, language: r.default_language.split("-")[0]!.toLowerCase() }));
}

/** Rejects a topic that is too like any idea ever held (dismissed ones too, as the old app did) or any video topic. */
export async function addIdea(db: pg.Pool, actor: GateActor, i: IdeaInput, channelId: string | null = null): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  if (channelId && !(await db.query("select 1 from youtube_channels where channel_id = $1", [channelId])).rowCount) return { ok: false, message: "That channel is not connected." };
  return insertIdea(db, i, "manual", actor.sessionId, channelId);
}

/** The idea researcher's door: the same checks and table as addIdea, marked origin 'research' (the owner's session id, or null for the worker). */
export async function addResearchIdea(db: pg.Pool, i: IdeaInput, sessionId: string | null, channelId: string | null = null): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  return insertIdea(db, i, "research", sessionId, channelId);
}

/** `db` may be one client inside a transaction (the API token's door). `by` adds who asked to the audit line. */
export async function insertIdea(db: Db, i: IdeaInput, origin: "manual" | "research", sessionId: string | null, channelId: string | null, by: { tokenId?: string } = {}): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const { rows: known } = await db.query<{ topic: string }>("select topic from ideas union all select topic from videos");
  const dup = findSimilar(i.topic, known.map((k) => k.topic));
  if (dup) return { ok: false, message: `Too like a topic you already have: "${dup.slice(0, 80)}".` };
  const { rows } = await db.query<{ id: string }>(
    "insert into ideas (topic, hook, why, sources, score, origin, channel_id) values ($1, $2, $3, $4::jsonb, $5, $6, $7) returning id",
    [i.topic, i.hook, i.why, JSON.stringify(i.sources), i.score, origin, channelId],
  );
  const id = rows[0]!.id;
  await recordAudit(db, "idea.added", { ideaId: id, sources: i.sources.length, origin, sessionId, channelId, ...by });
  return { ok: true, id };
}

export async function dismissIdea(db: pg.Pool, actor: GateActor, id: string): Promise<Result> {
  const r = await db.query("update ideas set status = 'dismissed', updated_at = now() where id = $1 and status = 'proposed'", [id]);
  if (r.rowCount === 0) return { ok: false, message: "That idea is no longer waiting." };
  await recordAudit(db, "idea.dismissed", { ideaId: id, sessionId: actor.sessionId });
  return { ok: true };
}

/** Turns a series idea into a series with its part list. The idea is claimed first, so pressing twice makes one series. */
export async function seriesFromIdea(db: pg.Pool, actor: GateActor, id: string): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const { rows } = await db.query<{ topic: string; why: string; extra: IdeaExtra; channel_id: string | null; lang: string | null }>(
    `update ideas i set status = 'drafting', updated_at = now() where i.id = $1 and i.status = 'proposed' and i.format = 'series'
     returning i.topic, i.why, i.extra, i.channel_id, (select default_language from youtube_channels c where c.channel_id = i.channel_id) as lang`,
    [id],
  );
  const i = rows[0];
  if (!i) return { ok: false, message: "That series idea is no longer waiting." };
  const back = () => db.query("update ideas set status = 'proposed' where id = $1 and status = 'drafting'", [id]);
  try {
    const made = await createSeries(db, actor, { title: i.topic.slice(0, SERIES_LIMITS.title), premise: i.why, channelId: i.channel_id, language: channelLang(i.lang), formats: "short", capMicroUsd: null, settings: {} });
    if (!made.ok) {
      await back();
      return made;
    }
    // Tied to the series before the parts are saved: if that fails, a second press must not make a second series.
    await db.query("update ideas set status = 'drafted', series_id = $2, updated_at = now() where id = $1", [id, made.id]);
    const planned = await planParts(db, made.id, i.extra.episodes ?? []);
    return planned.ok ? made : { ok: false, message: planned.message };
  } catch (e) {
    await back();
    throw e;
  }
}

const TRUE_STORY = "Tell this as a true story, in order, using only facts that can be sourced.";
const ideaNotes = (i: { hook: string; why: string; format: IdeaFormat; extra: IdeaExtra; kids: boolean }): string =>
  [
    i.format === "riddle" && i.extra.answer && `The riddle's answer: ${i.extra.answer}.${i.kids ? " The viewers are children: ask them to say the answer out loud; never ask for a comment." : ""}`,
    i.format === "story" && !i.extra.theme && TRUE_STORY,
    i.hook && `Hook: ${i.hook}`,
    i.why && `Why: ${i.why}`,
  ].filter(Boolean).join("\n");

/** What the New video form can be opened with. */
export interface FilmPrefill {
  topic: string;
  notes: string;
  channelId: string | null;
  /** A film is narrated in English or Tamil; any other channel language starts as English. */
  lang: "en" | "ta";
  /** A riddle opens on the riddle shape; a kids story on the story shape with its theme. */
  shape?: "story" | "riddle" | "ladder";
  theme?: string;
  /** An explainer idea's opening line, put in the form's hook box (which needs the ladder shape). */
  hook?: string;
}
export type IdeaPrefill = FilmPrefill & { id: string };

/** What "Make a film" fills the New video form with, or null (not a waiting idea, or a series). It starts nothing: only the form does. */
export async function ideaForFilm(db: pg.Pool, id: unknown): Promise<IdeaPrefill | null> {
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const r = await db.query<{ topic: string; hook: string; why: string; format: IdeaFormat; extra: IdeaExtra; channel_id: string | null; lang: string | null; type: string | null }>(
    "select i.topic, i.hook, i.why, i.format, i.extra, i.channel_id, c.default_language as lang, c.channel_type as type from ideas i left join youtube_channels c on c.channel_id = i.channel_id where i.id = $1 and i.status = 'proposed' and i.format <> 'series'",
    [id],
  );
  const i = r.rows[0];
  if (!i) return null;
  const rules = typeRules(i.type ?? "");
  const lang = channelLang(i.lang) === "ta" ? "ta" : "en";
  // The idea's hook is English, and the form refuses more than 200 characters: otherwise it stays in the notes.
  const boxed = (!i.type || rules === "explainer") && i.format === "explainer" && lang === "en" && i.hook.length > 0 && i.hook.length <= 200;
  const shape = i.format === "riddle" ? { shape: "riddle" as const } : i.extra.theme ? { shape: "story" as const, theme: i.extra.theme } : boxed ? { shape: "ladder" as const, hook: i.hook } : {};
  return { id, topic: i.topic, notes: ideaNotes({ ...i, ...(boxed ? { hook: "" } : {}), kids: rules === "kids" }), channelId: i.channel_id, lang, ...shape };
}

/** The form made a film from this idea: the idea now points at it. Does nothing for an idea that is no longer waiting. */
export async function markIdeaFilmed(db: pg.Pool, id: string, videoId: string, sessionId: string): Promise<void> {
  const r = await db.query("update ideas set status = 'drafted', video_id = $2, updated_at = now() where id = $1 and status = 'proposed'", [id, videoId]);
  if (r.rowCount) await recordAudit(db, "idea.filmed", { ideaId: id, videoId, sessionId });
}
