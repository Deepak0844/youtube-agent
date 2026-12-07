import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type pg from "pg";
import { actorProblem, ACTOR_REASON, type GateActor } from "@/server/core/approvals";
import { puppetProblem } from "@/server/animi/puppet-for";
import { isAnimiStyle } from "@/server/animi/jobs";
import { filmStyle, hasLookGate, isBlender, isWide, parseFilmRequest, type FilmRequest } from "@/server/core/film-form";
import { KnownFailure } from "@/server/core/paid-call";
import { approvalReaders } from "@/server/db/approval-readers";
import type { FilmBrief } from "@/server/mango/prompts";
import { recordAudit } from "@/server/db/audit";
import { getClaudeCodeStatus } from "@/server/db/claude-code";
import { createFilm, loadFilm, type AlsoLang, type FilmSeed } from "@/server/db/films";
import { loadKeyring } from "@/server/db/master-key";
import { advanceVideo, type EnqueueOnly } from "@/server/db/pipeline";
import { film3dProblem } from "@/server/db/worker-film3d";
import { approvedScript } from "@/server/db/stage-content";
import { loadEngineSwitch, loadFilmStopInr } from "@/server/db/system-settings";
import { createVideoRow, type VideoFormat, type VideoLanguage } from "@/server/db/videos";
import { partFilmProblem, seriesContext, type PartRef } from "@/server/db/series-context";
import { loadVoiceChoices } from "@/server/db/voice-profiles";
import { SIDECAR } from "@/server/mango/shape-check";
import { createVoiceFor } from "@/worker/stages/voice-for";

// SAFETY: the one place a Mango film is started, called only by the New video form. A film row lets the worker spend on
// the film, so nothing else makes one: no schedule, idea, series, sweep or API token.

export interface FilmChecks {
  /** Why no voice can be used for this film, or null. Reserves and pays nothing. */
  voiceProblem(lang: VideoLanguage, format: VideoFormat): Promise<string | null>;
  /** Why the voice profile the owner chose cannot be used, or null. Absent in a fake that never picks one. */
  voiceChoiceProblem?(name: string): Promise<string | null>;
}

const realChecks = (db: pg.Pool): FilmChecks => ({
  async voiceChoiceProblem(name) {
    const v = await loadVoiceChoices(db);
    if (v.defaultName === null) return "A voice profile can only be chosen when narration comes from VoiceStudio.";
    return v.profiles.some((p) => p.name === name) ? null : "That voice is not in VoiceStudio. Reload the page and pick one from the list.";
  },
  async voiceProblem(lang, format) {
    try {
      // The voice is only built, then dropped: nothing is spoken, reserved or paid. The local voices still need a scope named
      // to be built, so the films' own template is named (the film's voice step uses the video's real scopes).
      await createVoiceFor(db, () => loadKeyring())({ lang, format, kind: "mango", budgetScopes: ["video:mango"] });
      return null;
    } catch (e) {
      if (e instanceof KnownFailure) return e.message;
      throw e;
    }
  },
});

/** The first problem any of the items has, or null: the checks run in order and stop at the first. */
async function firstOf<T>(items: readonly T[], check: (item: T) => Promise<string | null>): Promise<string | null> {
  for (const item of items) {
    const problem = await check(item);
    if (problem) return problem;
  }
  return null;
}

/** Why a film could not start now, or null. The form shows it before the owner types anything. */
export async function filmBlocker(db: pg.Pool): Promise<string | null> {
  if (!(await loadEngineSwitch(db))) return "The film engine is switched off. Turn it on in Settings → System.";
  const claude = (await getClaudeCodeStatus(db)).last?.result;
  if (claude === "not_logged_in") return "Claude is not signed in. Open Settings → Models, press Connect Claude, then try again.";
  if (claude === "not_found") return "Claude Code is not installed where the studio runs, so no film can be made.";
  return null;
}

type Made = { ok: true; videoId: string } | { ok: false; message: string };

/**
 * The answer for a form that already made its film: that film when the same thing is asked again (a double submit). Asked
 * for something else (the Back button can bring a used form back), it is refused, never turned into the earlier film.
 */
async function existing(db: pg.Pool, requestId: string, brief: FilmBrief, also: AlsoLang[]): Promise<Made | null> {
  const row = (await db.query<{ video_id: string; brief: FilmBrief; also: AlsoLang[] }>("select video_id, brief, also from films where request_id = $1", [requestId])).rows[0];
  if (!row) return null;
  // The channel is saved as asked or as none (a channel that is not connected), so only the language is compared.
  const langs = (list: AlsoLang[]) => JSON.stringify(list.map((a) => [a.lang, a.voice ?? ""]));
  if (langs(row.also) !== langs(also)) return { ok: false, message: "This form was already used for another film. Reload the page to start a new one." };
  const asked = (b: FilmBrief) => JSON.stringify([b.topic, b.size, b.seconds, b.lang, b.notes ?? "", filmStyle(b.style)?.id, b.slowerPct ?? 0, b.shape ?? "", b.niche ?? "", b.theme ?? "", b.genre ?? "", b.voice ?? "", b.hook ? [b.hook.text, b.hook.textEn ?? "", b.hook.formula] : "", b.checkPictures ?? false]);
  return asked(row.brief) === asked(brief) ? { ok: true, videoId: row.video_id } : { ok: false, message: "This form was already used for another film. Reload the page to start a new one." };
}

export async function startFilm(db: pg.Pool, queue: EnqueueOnly, actor: GateActor, input: FilmRequest, checks: FilmChecks = realChecks(db), part?: PartRef): Promise<{ ok: true; videoId: string } | { ok: false; message: string }> {
  if (actorProblem(actor)) return { ok: false, message: ACTOR_REASON };
  const parsed = parseFilmRequest(input);
  if (!parsed.ok) return parsed;
  const { channelId, requestId, also = [], ...brief } = parsed.value;
  const made = await existing(db, requestId, brief, also);
  if (made) return made;
  // A series part: what it is told and what it may not change are read here, never taken from the form.
  if (part) {
    const context = await seriesContext(db, part);
    if (!context.ok) return context;
    const problem = partFilmProblem(brief, context.genre, context.locked);
    if (problem) return { ok: false, message: problem };
    Object.assign(brief, { series: context.series });
  }
  const format: VideoFormat = isWide(brief.size) ? "long" : "short";
  // A Blender film is refused before anything is made or spent when this computer cannot draw it. A browser cartoon film
  // is asked of its drawer as it starts, before anything is spent.
  const blocked = (await filmBlocker(db)) ?? (isBlender(brief.style) ? await film3dProblem(db) : null) ?? (isAnimiStyle(brief.style) ? await puppetProblem(db) : null) ?? (await checks.voiceProblem(brief.lang, format)) ?? (brief.voice ? await checks.voiceChoiceProblem?.(brief.voice) ?? null : null) ?? (await firstOf(also, async (a) => (await checks.voiceProblem(a.lang, format)) ?? (a.voice ? (await checks.voiceChoiceProblem?.(a.voice)) ?? null : null)));
  if (blocked) return { ok: false, message: blocked };
  if (channelId !== null && !(await db.query("select 1 from youtube_channels where channel_id = $1 and status = 'connected'", [channelId])).rowCount) return { ok: false, message: "That channel is not connected." };
  // A channel that is not connected (any more) is saved as none: the extra film is still made, and not uploaded.
  const connected = new Set((await db.query<{ channel_id: string }>("select channel_id from youtube_channels where status = 'connected'")).rows.map((r) => r.channel_id));
  const wanted: AlsoLang[] = also.map((a) => ({ ...a, channelId: a.channelId !== null && connected.has(a.channelId) ? a.channelId : null }));
  const limit = await loadFilmStopInr(db);

  // The video and its film row are made together: a Mango video without one is never worked on.
  const client = await db.connect();
  let videoId: string;
  try {
    await client.query("begin");
    videoId = (await createVideoRow(client, { format, kind: "mango", language: brief.lang, topic: brief.topic, notes: brief.notes ?? null, channelId })).id;
    await createFilm(client, videoId, brief, limit, requestId, { reviewFrames: hasLookGate(brief), also: wanted });
    await recordAudit(client, "video.created", { videoId, language: brief.lang, kind: "mango", format, sessionId: actor.sessionId });
    await client.query("commit");
  } catch (e) {
    await client.query("rollback").catch(() => undefined);
    // Two submits at once: the other one won, and its film is this submit's film.
    const won = (e as { code?: string }).code === "23505" ? await existing(db, requestId, brief, also) : null;
    if (won) return won;
    throw e;
  } finally {
    client.release();
  }
  try {
    await advanceVideo(db, queue, videoId, approvalReaders);
  } catch {
    /* best effort: the worker's sweep starts it */
  }
  return { ok: true, videoId };
}

/**
 * What a language version starts from: its main film's approved plan, with the sidecar and label texts the finished main film
 * has in its folder. Null when the main film asks for no other language, or is not a film a language version can be made of.
 * Read before the owner's approval is written, so the approval's own transaction does only database work.
 */
export async function versionSeed(db: pg.Pool, root: string, mainVideoId: string): Promise<FilmSeed | null> {
  const film = await loadFilm(db, mainVideoId);
  if (!film || film.also.length === 0 || film.brief.style !== "cartoon-world") return null;
  const approved = await approvedScript(db, mainVideoId);
  if (!approved.ok) return null;
  const { lines, treatment, facts } = approved.script;
  if (typeof treatment !== "string" || typeof facts !== "string") return null;
  const dir = path.join(root, "videos", mainVideoId, "mango");
  const sidecarName = film.brief.shape === "ladder" || film.brief.shape === "story" ? path.basename(SIDECAR[film.brief.shape]) : null;
  const turns = sidecarName ? await readFile(path.join(dir, sidecarName), "utf8").then((text) => ({ name: sidecarName, text }), () => null) : null;
  // events.json holds the labels as the finished film shows them (film made before labels were saved there: none, and its labels stay as they are)
  const events = await readFile(path.join(dir, "events.json"), "utf8").then((t) => JSON.parse(t) as { texts?: Array<{ id?: unknown; text?: unknown }> }, () => ({}) as { texts?: Array<{ id?: unknown; text?: unknown }> });
  const texts: Record<string, string> = {};
  for (const t of events.texts ?? []) if (typeof t.id === "string" && typeof t.text === "string") texts[t.id] = t.text;
  return { lines, treatment, facts, turns, texts };
}

/**
 * Makes the language versions a film asked for, in the transaction that approves it (so they are never lost). One per
 * language, once. Nothing is started here: the caller starts each one after the commit.
 */
export async function makeVersions(client: pg.PoolClient, mainVideoId: string, seed: FilmSeed | null): Promise<string[]> {
  const film = await loadFilm(client, mainVideoId);
  if (!film || !seed || film.also.length === 0 || film.brief.style !== "cartoon-world") return [];
  const made: string[] = [];
  for (const a of film.also) {
    const connected = a.channelId !== null && (await client.query("select 1 from youtube_channels where channel_id = $1 and status = 'connected'", [a.channelId])).rowCount === 1;
    // Another language has another voice and another hook, and a language version never stops for test pictures or draws again.
    const brief: FilmBrief = { ...film.brief, lang: a.lang, source: { videoId: mainVideoId } };
    delete brief.hook;
    if (a.voice) brief.voice = a.voice;
    else delete brief.voice;
    delete brief.checkPictures;
    // One at a time inside the transaction: a second approval of the same film finds the language already made.
    await client.query("savepoint version");
    try {
      const video = await createVideoRow(client, { format: isWide(brief.size) ? "long" : "short", kind: "mango", language: a.lang, topic: brief.topic, notes: brief.notes ?? null, channelId: connected ? a.channelId : null });
      await createFilm(client, video.id, brief, film.limitInr, randomUUID(), { sourceVideoId: mainVideoId, seed });
      await recordAudit(client, "video.created", { videoId: video.id, language: a.lang, kind: "mango", sourceVideoId: mainVideoId });
      await client.query("release savepoint version");
      made.push(video.id);
    } catch (e) {
      if ((e as { code?: string }).code !== "23505") throw e;
      await client.query("rollback to savepoint version");
    }
  }
  return made;
}
