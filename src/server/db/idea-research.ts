import type pg from "pg";
import { channelDue, channelLang, IDEA_FRESH_DAYS, RESEARCH_CAP_USD, SEEDS_CAP_USD, parseResearchIdeas, parseSeeds, researchPrompt, seedsPrompt, type ChannelResearchState, type ReferenceChannel } from "@/server/core/idea-research";
import type { Evidence } from "@/server/core/idea-score";
import { learningNotes } from "@/server/core/insights";
import { outliers as findOutliers } from "@/server/core/research";
import { recordAudit } from "./audit";
import { collectEvidence, type EvidenceDeps } from "./idea-evidence";
import { addResearchIdea, saveIdeaProof, setChannelType } from "./ideas";
import { loadInsightShorts, ModelUnavailable, type By, type InsightsModel } from "./insights";

// The idea researcher (Phase 6.4), once per CONNECTED channel: a small capped model call picks search phrases (and, the first time, the
// channel's type), the app gathers YouTube and web evidence for them, and a second capped call writes ideas that cite it. The model has
// no tools. Its replies are parsed as data and each idea goes through the normal ideas door as 'proposed' for that channel. Nothing
// here drafts, approves or uploads. One run at a time across the web app and the worker: a database advisory lock.

// Eight ideas with riddle answers and series part lists do not fit the default reply length.
const IDEAS_OUTPUT_TOKENS = 3500;
const LOCK_KEY = 6_040_001; // arbitrary fixed id for "idea research is running"
const micro = (usd: number) => Math.round(usd * 1_000_000);

export interface ResearchResult { added: number; costMicroUsd: number; message: string }

interface ChannelRow extends ChannelResearchState {
  id: string;
  channelId: string;
  title: string;
  language: string;
  description: string;
  descriptionStale: boolean;
  type: string;
  ytTopics: string[];
}

/** The connected channels with their own backlog and hours since their last research, by the database clock. */
async function connectedChannels(db: Pick<pg.Pool, "query">): Promise<ChannelRow[]> {
  const { rows } = await db.query<{ id: string; channel_id: string; title: string; default_language: string; description: string; stale: boolean; channel_type: string; yt_topics: string[]; backlog: string; hours: string | null }>(
    `select c.id, c.channel_id, c.title, c.default_language, c.description, c.channel_type, c.yt_topics,
            (c.description = '' or c.description_fetched_at is null or c.description_fetched_at < now() - interval '7 days') as stale,
            (select count(*) from ideas i where (i.channel_id = c.channel_id or (i.channel_id is null and i.origin = 'research')) and i.status = 'proposed' and i.created_at > now() - interval '${IDEA_FRESH_DAYS} days')::text as backlog,
            (select (extract(epoch from now() - max(a.at)) / 3600)::text from audit_log a where a.event = 'ideas.researched' and a.detail->>'channelId' = c.channel_id) as hours
       from youtube_channels c where c.status = 'connected' order by c.created_at, c.id`,
  );
  return rows.map((r) => ({
    id: r.id, channelId: r.channel_id, title: r.title, language: r.default_language, description: r.description, descriptionStale: r.stale, type: r.channel_type, ytTopics: r.yt_topics,
    backlog: Number(r.backlog), hoursSinceResearch: r.hours === null ? null : Number(r.hours),
  }));
}

/** Scheduler inputs, by the database clock. */
export async function researchState(db: Pick<pg.Pool, "query">, istDate: string): Promise<{ hoursSinceLastRun: number | null; runsToday: number; channels: ChannelResearchState[] }> {
  const { rows } = await db.query<{ hours: string | null; today: string }>(
    `select (select (extract(epoch from now() - max(started_at)) / 3600)::text from schedule_runs where job = 'research') as hours,
            (select count(*) from schedule_runs where job = 'research' and run_key like $1)::text as today`,
    [`${istDate}.%`],
  );
  const r = rows[0]!;
  return { hoursSinceLastRun: r.hours === null ? null : Number(r.hours), runsToday: Number(r.today), channels: await connectedChannels(db) };
}

const cleanSample = (title: string): string => title.replace(/#shorts?\b/gi, "").replace(/\s+/g, " ").trim();

async function context(db: pg.Pool, now: Date, ch: ChannelRow) {
  const [known, own, recent, watched, vids, shorts] = await Promise.all([
    db.query<{ topic: string }>("select topic from (select topic, created_at from ideas union all select topic, created_at from videos) t order by created_at desc"),
    db.query<{ topic: string }>("select topic from (select topic, created_at from ideas where channel_id = $1 union all select topic, created_at from videos where channel_id = $1) t order by created_at desc", [ch.channelId]),
    db.query<{ topic: string }>("select topic from videos where channel_id = $1 order by created_at desc limit 20", [ch.channelId]),
    db.query<{ competitor_id: string; title: string; description: string; default_language: string }>("select competitor_id, title, description, default_language from research_watch where owner_channel_id = $1 order by added_at desc limit 5", [ch.channelId]),
    db.query<{ video_id: string; competitor_id: string; title: string; published_at: Date | null; views: string }>("select video_id, competitor_id, title, published_at, views::text from research_videos where owner_channel_id = $1", [ch.channelId]),
    loadInsightShorts(db),
  ]);
  const seen = new Set<string>();
  const breakouts: Evidence[] = findOutliers(vids.rows.map((r) => ({ videoId: r.video_id, competitorId: r.competitor_id, title: r.title, publishedAt: r.published_at, views: Number(r.views) })), now)
    .filter((o) => !seen.has(o.title) && !!seen.add(o.title))
    .map((o, i) => ({ n: i + 1, kind: "video", phrase: "watched channel", url: `https://www.youtube.com/shorts/${o.videoId}`, title: o.title, views: o.views, subs: null, xMedian: o.xMedian, ageDays: o.ageDays }));
  const referenceTitles: string[] = [];
  const references: ReferenceChannel[] = watched.rows.map((w) => {
    const mine = vids.rows.filter((v) => v.competitor_id === w.competitor_id);
    const byViews = [...mine].sort((a, b) => Number(b.views) - Number(a.views)).slice(0, 4);
    const byDate = [...mine].sort((a, b) => (b.published_at?.getTime() ?? 0) - (a.published_at?.getTime() ?? 0)).slice(0, 2);
    const sampleTitles = [...new Set([...byViews, ...byDate].map((v) => cleanSample(v.title)).filter(Boolean))].slice(0, 6);
    referenceTitles.push(...mine.map((v) => cleanSample(v.title)).filter(Boolean));
    return { title: w.title, description: w.description, language: w.default_language, sampleTitles };
  });
  return { known: known.rows.map((r) => r.topic), own: own.rows.map((r) => r.topic), recent: recent.rows.map((r) => r.topic), breakouts, references, referenceTitles, notes: learningNotes(shorts) };
}

export interface ResearchOptions {
  now?: Date;
  /** Research only this channel (the owner chose it): skips the backlog and 20 hour checks, never the cap or the one-attempt rule. */
  channelId?: string;
  /** Reads a stale or empty channel description (by channel row id). Failures are ignored: research goes on without it. */
  refreshDescription?: (rowId: string) => Promise<unknown>;
  /** The YouTube and web sources for one channel. Without it only watched channels' breakout videos are evidence. */
  evidence?: (ch: { id: string; language: string; type: string }) => EvidenceDeps;
}

const NO_SOURCES: EvidenceDeps = { youtube: async () => ({ ok: true, videos: [] }), web: async () => [], quotaLeft: async () => Number.MAX_SAFE_INTEGER };

/**
 * Never throws for "no model", "unpriced", "spend limit" or "already running": it returns a message with added = 0 (the scheduler logs it as ok).
 * A refused model or a spend limit ends the whole run (no further channel is tried). Other failures throw, so the scheduler records run_failed.
 */
export async function runIdeaResearch(db: pg.Pool, model: InsightsModel, by: By, opts: ResearchOptions = {}): Promise<ResearchResult> {
  const now = opts.now ?? new Date();
  const sessionId = by.kind === "session" ? by.sessionId : null;
  const none = (message: string): ResearchResult => ({ added: 0, costMicroUsd: 0, message });
  const lock = await db.connect();
  let unlocked = false;
  try {
    if (!(await lock.query<{ ok: boolean }>("select pg_try_advisory_lock($1) as ok", [LOCK_KEY])).rows[0]!.ok) return none("skipped: a research run is already going");
    const all = await connectedChannels(db);
    const picked = opts.channelId ? all.filter((c) => c.channelId === opts.channelId) : all.filter(channelDue);
    if (picked.length === 0) return none(opts.channelId ? "skipped: that channel is not connected" : "skipped: no connected channel needs ideas right now");
    const day = now.toISOString().slice(0, 10);
    let added = 0;
    let cost = 0;
    let done = 0;
    let stopped = "";
    let capHit = false;
    const problems = new Set<string>();
    /** null: this channel's period was already started. A refusal ends the run. */
    const ask = async (prompt: string, period: string, maxUsd: number, maxOutputTokens?: number): Promise<{ text: string; spent: number; overCap: boolean } | null> => {
      try {
        const out = await model.run({ kind: "research", period, maxUsd, prompt, maxOutputTokens });
        const spent = micro(Number.isFinite(out.costUsd) && out.costUsd > 0 ? out.costUsd : 0);
        const overCap = spent > micro(maxUsd);
        return { text: overCap ? "" : out.text, spent, overCap };
      } catch (e) {
        if (!(e instanceof ModelUnavailable)) throw e;
        if (!/already started/.test(e.message)) stopped = e.message;
        return null;
      }
    };
    for (let ch of picked) {
      if (stopped) break;
      if (opts.refreshDescription && ch.descriptionStale) {
        try {
          await opts.refreshDescription(ch.id);
          ch = (await connectedChannels(db)).find((c) => c.id === ch.id) ?? ch;
        } catch {
          // not fatal: research goes on with what we have (or without a description)
        }
      }
      const c = await context(db, now, ch);
      if (!ch.type && !ch.description && ch.ytTopics.length === 0 && c.recent.length === 0) {
        problems.add(`set the channel type for ${ch.title || ch.channelId}: there is nothing to learn it from`);
        continue;
      }
      const others = all.filter((o) => o.id !== ch.id);
      // One attempt per channel and period: the counter makes the period new after each audited run, so a second run the same day pays
      // again, but a run that started and never finished is not repeated (the model door refuses the same period).
      const { rows } = await db.query<{ n: string }>("select count(*)::text as n from audit_log where event = 'ideas.researched' and detail->>'channelId' = $1 and at >= $2::date", [ch.channelId, day]);
      const period = `${day}.${Number(rows[0]!.n) + 1}.${ch.channelId}`;
      const language = channelLang(ch.language);
      const seeds = await ask(seedsPrompt({ title: ch.title, description: ch.description, language, recentTitles: c.recent, ytTopics: ch.ytTopics, breakoutTitles: c.breakouts.map((b) => b.title), knownType: ch.type, references: c.references }), `${period}.seeds`, SEEDS_CAP_USD);
      if (!seeds) continue;
      const { type: found, phrases } = parseSeeds(seeds.text);
      const type = ch.type || found;
      if (!ch.type && found) await setChannelType(db, ch.id, found, "auto", sessionId);
      const gathered = await collectEvidence(opts.evidence?.({ id: ch.id, language: ch.language, type }) ?? NO_SOURCES, phrases, c.breakouts, now, type);
      for (const p of gathered.problems) problems.add(p);
      const videos = gathered.evidence.filter((e) => e.kind === "video").length;
      const pages = gathered.evidence.length - videos;
      if (videos > 0 && pages === 0) problems.add("web search gave no pages");
      let spent = seeds.spent;
      let overCap = seeds.overCap;
      let n = 0;
      if (gathered.evidence.length === 0) problems.add("found no videos or pages to work from, so no ideas were written");
      else {
        const out = await ask(
          researchPrompt({ channel: { title: ch.title, language, description: ch.description, type }, existing: [...new Set([...c.own, ...c.known])], others, recentTitles: c.recent, references: c.references, notes: c.notes, evidence: gathered.evidence }),
          period, RESEARCH_CAP_USD, IDEAS_OUTPUT_TOKENS,
        );
        if (out) {
          spent += out.spent;
          overCap ||= out.overCap;
          for (const i of parseResearchIdeas(out.text, c.known, gathered.evidence, type, c.referenceTitles)) {
            const r = await addResearchIdea(db, i, sessionId, i.general && others.length ? null : ch.channelId);
            if (!r.ok) continue;
            await saveIdeaProof(db, r.id, i);
            n++;
          }
        }
      }
      await recordAudit(db, "ideas.researched", { by: by.kind, sessionId, channelId: ch.channelId, added: n, costMicroUsd: spent, overCap, videos, pages });
      capHit ||= overCap;
      added += n;
      cost += spent;
      done++;
    }
    if (done === 0 && stopped) return none(`skipped: ${stopped}`);
    const base = `${added} idea${added === 1 ? "" : "s"} added across ${done} channel${done === 1 ? "" : "s"}`;
    const notes = [capHit && "a model call cost more than the cap, so its reply was dropped", stopped && `stopped: ${stopped}`, ...problems].filter(Boolean);
    return { added, costMicroUsd: cost, message: notes.length ? `${base}; ${notes.join("; ")}` : base };
  } finally {
    unlocked = await lock.query("select pg_advisory_unlock($1)", [LOCK_KEY]).then(() => true, () => false);
    lock.release(!unlocked); // a connection that may still hold the lock is destroyed, not reused
  }
}
