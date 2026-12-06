import type pg from "pg";
import type { GateActor } from "@/server/core/approvals";
import { findSimilar, type IdeaInput } from "@/server/core/ideas";
import { channelLang } from "@/server/core/idea-research";
import type { Lang } from "@/server/core/lang";
import { recordAudit } from "@/server/db/audit";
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
}

type Result = { ok: true } | { ok: false; message: string };

export async function listIdeas(db: pg.Pool): Promise<IdeaRow[]> {
  const { rows } = await db.query<Omit<IdeaRow, "videoId" | "score" | "channelId" | "channelTitle" | "language" | "createdAt"> & { created_at: Date; video_id: string | null; score: string; channel_id: string | null; title: string | null; lang: string | null }>(
    `select i.id, i.topic, i.hook, i.why, i.sources, i.score, i.status, i.video_id, i.channel_id, i.created_at, c.title, c.default_language as lang
       from ideas i left join youtube_channels c on c.channel_id = i.channel_id
      where i.status <> 'dismissed' order by (i.status = 'proposed') desc, (i.created_at at time zone 'Asia/Kolkata')::date desc, i.score desc, i.created_at`,
  );
  return rows.map(({ video_id, score, channel_id, title, lang, created_at, ...r }) => ({ ...r, createdAt: created_at, score: Number(score), videoId: video_id, channelId: channel_id, channelTitle: title ?? "", language: channelLang(lang) }));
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

const ideaNotes = (i: { hook: string; why: string }): string => [i.hook && `Hook: ${i.hook}`, i.why && `Why: ${i.why}`].filter(Boolean).join("\n");

/** What the New video form can be opened with. */
export interface FilmPrefill {
  topic: string;
  notes: string;
  channelId: string | null;
  /** A film is narrated in English or Tamil; any other channel language starts as English. */
  lang: "en" | "ta";
}
export type IdeaPrefill = FilmPrefill & { id: string };

/** What "Make a film" fills the New video form with, or null (not a waiting idea). It starts nothing: only the form does. */
export async function ideaForFilm(db: pg.Pool, id: unknown): Promise<IdeaPrefill | null> {
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const r = await db.query<{ topic: string; hook: string; why: string; channel_id: string | null; lang: string | null }>(
    "select i.topic, i.hook, i.why, i.channel_id, c.default_language as lang from ideas i left join youtube_channels c on c.channel_id = i.channel_id where i.id = $1 and i.status = 'proposed'",
    [id],
  );
  const i = r.rows[0];
  return i ? { id, topic: i.topic, notes: ideaNotes(i), channelId: i.channel_id, lang: channelLang(i.lang) === "ta" ? "ta" : "en" } : null;
}

/** The form made a film from this idea: the idea now points at it. Does nothing for an idea that is no longer waiting. */
export async function markIdeaFilmed(db: pg.Pool, id: string, videoId: string, sessionId: string): Promise<void> {
  const r = await db.query("update ideas set status = 'drafted', video_id = $2, updated_at = now() where id = $1 and status = 'proposed'", [id, videoId]);
  if (r.rowCount) await recordAudit(db, "idea.filmed", { ideaId: id, videoId, sessionId });
}
