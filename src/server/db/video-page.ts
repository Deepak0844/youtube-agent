import type { FilmState } from "@/server/mango/steps";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { coverStillFiles } from "@/server/mango/cover-stills";
import { objectNames, filmUsedInr, nextFilmLimit, memoryNote } from "@/server/core/film-view";
import { listKept } from "@/server/storage/model-library";
import { storageRoot } from "@/server/storage/paths";
import type pg from "pg";
import { engineRunsOfVideo, engineUsageByStage } from "@/server/db/engine-runs";
import { engineRunView, engineTotals, usageLine } from "@/server/engine/usage";
import { loadInrRate } from "@/server/db/system-settings";
import { costByStep, FILM_STEP_LABELS, FILM_STEP_VERBS, filmEta, moneyLine, stoppedByLimit } from "@/server/core/film-view";
import { isEnginePause, istTime } from "@/server/engine/limit";
import { filmStyle, hasLookGate, is3d, isBlender } from "@/server/core/film-form";
import { loadFilm, type FilmRow, lastFilmRunEnd } from "@/server/db/films";
import { loadLiveSubject, needsSubject, type Subject } from "@/server/models/subject";
import { subjectWords } from "@/server/models/subject-search";
import { redactLine } from "@/server/core/log-redact";
import { STAGE_NAMES, stagePlan, type RunStatus, type StageName } from "@/server/core/pipeline-plan";
import { logTime, median, parseFindings, scriptSuggestion, stageViews, type QaFinding, type RunFact, type StageGate, type StageView } from "@/server/core/video-page-view";
import type { GateId } from "@/server/core/gates";
import { approvalReaders } from "@/server/db/approval-readers";
import { approvalState } from "@/server/db/approvals";
import { getEngineConfig } from "@/server/db/engine-config";
import { readNextAction } from "@/server/db/pipeline";
import { mediaSigner, uploadFor } from "@/server/db/queue-data";
import { latestContent, type ContentKind, type VideoRow } from "@/server/db/videos";

// Everything /videos/[id] shows, read in one place. Read only. Media paths never leave this file: the page gets signed,
// expiring URLs (or null when the media key is locked or the file does not exist).

export interface VideoHead {
  id: string;
  topic: string;
  language: VideoRow["language"];
  kind: VideoRow["kind"];
  format: VideoRow["format"];
  status: VideoRow["status"];
  createdAt: string;
  /** null = default look */
  style: string | null;
  captionStyle: string | null;
}
export interface LogRow { time: string; level: "info" | "warn" | "error"; text: string }
export interface AuditItem { id: string; at: string; event: string; detail: Record<string, unknown> }
export interface SpendRow { stage: string; spentMicroUsd: number; heldMicroUsd: number }
export interface FilmPanelData {
  /** The film's style, by name. */
  style: string;
  limitInr: number;
  usedInr: number;
  money: string;
  steps: Array<{ label: string; inr: number; minutes: number }>;
  /** The step being made now, or null. `percent` is null while it cannot be measured. */
  running: { label: string; percent: number | null; eta: string; /** what is happening now, and the IST time that was last heard */ note: string | null; heard: string | null } | null;
  /** Why the film is paused by the Claude usage limit, or null. */
  paused: string | null;
  /** The film's present limit stopped it: raising it is offered. Running the step again stays its own button. */
  allowMore: boolean;
  /** The limit "Allow ₹100 more" would give. */
  nextLimitInr: number;
  /** On a film its limit stopped: by when to run it again so it stays cheap. */
  memory: string | null;
  /** The made film's papers, as signed links; empty before it is made or while the media key is locked. */
  downloads: Array<{ label: string; href: string }>;
  /** The owner and the AI about this film (Anything in 3D only); `pending` is a note being worked on now. */
  chat?: { messages: NonNullable<FilmState["chat"]>; pending: string | null };
  /** The made film's new objects. `kept`: this video's one is in the owner's library. */
  objects: Array<{ name: string; src: string | null; kept: boolean }>;
  /** Anything in 3D kit 2: the subject model picker on the script step. `pictures` are the pieces pictures, signed. */
  subject?: { needed: boolean; words: string; state: Subject | null; pictures: string[] };
}

export interface VideoPage {
  head: VideoHead;
  /** A Mango film made from the app, else null. */
  film: FilmPanelData | null;
  /** Language versions around this film (see loadVersions). */
  versions: VersionsView;
  /** Plain note when a code-scene video was switched to the scene kit; null otherwise. */
  /** Claude engine usage per step (ADR 0015), only steps that ran on the engine. */
  engineUsage: Array<{ stage: string; line: string }>;
  /** One row per engine run of this video (the Cost tab's Claude engine section), and the sum; empty when the engine never ran. */
  engineRuns: Array<ReturnType<typeof engineRunView>>;
  engineTotals: ReturnType<typeof engineTotals> | null;
  /** The frame check of a code scene as one plain sentence (a warning when it found problems or did not run), or null. */
  frameReviewNote: { text: string; warn: boolean } | null;
  stages: StageView[];
  /** The newest run status per stage, for the re-run buttons. */
  runStatus: Partial<Record<StageName, RunStatus>>;
  /** an upload row exists that is not a failed one: the file is spoken for */
  hasUpload: boolean;
  /** the newest upload's state, for the Publish step */
  uploadStatus: Awaited<ReturnType<typeof uploadFor>>;
  /** While the latest upload is uploading: how much has gone up, as a whole percent (null when not uploading or size unknown). */
  uploadPct: number | null;
  /** Voice that made the narration (null on old rows) and the voice route now (null when none). */
  /** Median past duration per stage (ms), or null when fewer than 3 past runs exist. */
  estimates: Partial<Record<StageName, number | null>>;
  openGate: GateId | null;
  script: { body: unknown; approved: boolean; version: number } | null;
  /** The engine's suggested video type for this script (suggestion only), from the newest finished draft step; null when none. */
  scriptSuggestion: ReturnType<typeof scriptSuggestion>;
  beats: unknown;
  evidence: { body: unknown; fileSrc: string | null } | null;
  titles: unknown;
  metadata: unknown;
  costPlan: unknown;
  costPlanTotalMicroUsd: number | null;
  spend: { totalMicroUsd: number; heldMicroUsd: number; rows: SpendRow[] };
  qa: { findings: QaFinding[]; stills: string[] } | null;
  videoSrc: string | null;
  /** Pictures of the film without captions, for the Reel cover (Mango world films only; [] otherwise). */
  coverStills: string[];
  posterSrc: string | null;
  audit: AuditItem[];
  log: LogRow[];
}

/** The saved frame_review record -> a sentence for the video page. The record holds only cleaned, capped text. */
export function frameReviewNote(body: unknown): { text: string; warn: boolean } | null {
  const b = asObj(body);
  if (b.status === "done" && Array.isArray(b.frames)) {
    if (b.ok === true) return { text: "Frame check: a reviewer looked at key frames and found nothing wrong.", warn: false };
    const bad = b.frames.map(asObj).filter((f) => f.showsWhatIsSaid === false || (Array.isArray(f.problems) && f.problems.length > 0));
    const first = bad.map((f) => (typeof f.fix === "string" ? f.fix : "")).find((x) => x !== "");
    return { text: `Frame check: a reviewer saw problems in ${bad.length} of ${b.frames.length} key frames.${first ? ` For example: ${first.slice(0, 140)}` : ""} Look at the video before you publish.`, warn: true };
  }
  if ((b.status === "skipped" || b.status === "unavailable") && typeof b.reason === "string") return { text: b.reason.slice(0, 240), warn: true };
  return null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const asObj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const clip = (s: string, n = 240) => (s.length > n ? s.slice(0, n) + "..." : s);

/** Median past duration per stage over the newest 50 succeeded runs of any video. created_at to updated_at, so it includes queue wait. */
export async function stageEstimates(db: pg.Pool): Promise<Partial<Record<StageName, number | null>>> {
  const { rows } = await db.query<{ name: string; ms: number }>(
    `select name, ms from (
       select name, extract(epoch from (updated_at - created_at)) * 1000 as ms,
              row_number() over (partition by name order by created_at desc) as rn
         from stage_runs where status = 'succeeded' and name = any($1)
     ) t where rn <= 50`,
    [[...STAGE_NAMES]],
  );
  const by = new Map<string, number[]>();
  for (const r of rows) by.set(r.name, [...(by.get(r.name) ?? []), Number(r.ms)]);
  const out: Partial<Record<StageName, number | null>> = {};
  for (const n of STAGE_NAMES) out[n] = median(by.get(n) ?? []);
  return out;
}

const EVENT_TEXT: Record<string, string> = {
  "stage.started": "started", "stage.succeeded": "finished", "stage.failed": "failed", "stage.needs_decision": "needs your decision", "stage.cancelled": "cancelled",
  "gate.waiting": "waiting for you", "gate.approved": "approved", "gate.sent_back": "sent back", "video.created": "video created", "video.done": "video finished", "video.failed": "video failed",
};

/** The Claude engine section of the Cost tab: money shown as everywhere else (dollars, rupees in brackets), times in IST. */
async function engineSection(db: pg.Pool, videoId: string): Promise<{ engineRuns: VideoPage["engineRuns"]; engineTotals: VideoPage["engineTotals"] }> {
  const runs = await engineRunsOfVideo(db, videoId).catch(() => []);
  if (runs.length === 0) return { engineRuns: [], engineTotals: null };
  const rate = await loadInrRate(db).catch(() => null);
  return { engineRuns: runs.map((r) => engineRunView(r, rate)), engineTotals: engineTotals(runs, rate) };
}

/** How long this step took on earlier films, newest first. */
async function pastFilmMs(db: pg.Pool, videoId: string, stage: string, style: string | undefined): Promise<number[]> {
  // Each 3D look is timed against its own films only; the web-page looks are timed together.
  const r = await db.query<{ ms: number }>(
    `select extract(epoch from (s.updated_at - s.created_at)) * 1000 as ms from stage_runs s join films f on f.video_id = s.video_id
      where s.name = $2 and s.status = 'succeeded' and s.video_id <> $1 and case when f.brief->>'style' in ('blender-3d', 'cartoon-world') then f.brief->>'style' else '' end = $3 order by s.created_at desc limit 20`,
    [videoId, stage, is3d(style) ? style : ""],
  );
  return r.rows.map((x) => Number(x.ms));
}

const FILM_PAPERS = [["subtitles.srt", "Captions (subtitles.srt)"], ["CREDITS.txt", "Credits (CREDITS.txt)"]] as const;

/** Only a finished film step has papers, and only the ones it saved. */
function filmDownloads(videoId: string, render: { status?: RunStatus; result: unknown }, sign: Awaited<ReturnType<typeof mediaSigner>>): FilmPanelData["downloads"] {
  const kept = render.status === "succeeded" ? asObj(render.result).files : undefined;
  if (!Array.isArray(kept) || !sign) return [];
  return FILM_PAPERS.flatMap(([name, label]) => {
    const href = kept.includes(name) ? sign(`videos/${videoId}/${name}`) : null;
    return href ? [{ label, href }] : [];
  });
}

/** What the finished film step can offer for keeping. */
async function filmNewObjects(videoId: string, render: { status?: RunStatus; result: unknown }, sign: Awaited<ReturnType<typeof mediaSigner>>): Promise<FilmPanelData["objects"]> {
  const names = render.status === "succeeded" ? objectNames(asObj(render.result).objects) : [];
  if (names.length === 0) return [];
  const kept = new Set((await listKept(storageRoot())).filter((k) => k.videoId === videoId).map((k) => k.name));
  return names.map((name) => ({ name, src: sign?.(`videos/${videoId}/object-${name}.jpg`) ?? null, kept: kept.has(name) }));
}

/** The subject picker's data: the search words (the topic's, or the ones last used) and the pieces pictures as signed links. */
async function filmSubject(db: pg.Pool, film: FilmRow, sign: Awaited<ReturnType<typeof mediaSigner>>): Promise<NonNullable<FilmPanelData["subject"]>> {
  const needed = needsSubject(film);
  const state = needed ? await loadLiveSubject(db, film.videoId) : null;
  const words = state?.status === "trying" ? state.words : subjectWords(film.brief.topic);
  const model = state?.status === "ready" || state?.status === "chosen" ? state.model : null;
  const pictures = (model?.pictures ?? []).map((f) => sign?.(f) ?? null).filter((x): x is string => x !== null);
  return { needed, words, state, pictures };
}

async function filmPanel(db: pg.Pool, film: FilmRow, facts: Partial<Record<StageName, RunFact>>, results: ReadonlyMap<string, unknown>, live: boolean): Promise<Omit<FilmPanelData, "downloads" | "objects">> {
  const rate = await loadInrRate(db);
  const usedInr = filmUsedInr(film.liveUsd, film.state.spentUsd, rate);
  let running: FilmPanelData["running"] = null;
  let paused: string | null = null;
  let allowMore = false;
  for (const step of ["draft", "look", "render"] as const) {
    const r = facts[step];
    if (!r || !live) continue;
    if (r.status === "running") {
      const note = asObj(results.get(step)).note;
      running = { label: FILM_STEP_LABELS[step], percent: r.percent, eta: filmEta({ step, startedAt: r.createdAt, now: Date.now(), pastMs: await pastFilmMs(db, film.videoId, step, film.brief.style), film3d: isBlender(film.brief.style) }), note: typeof note === "string" ? note : null, heard: typeof note === "string" ? `${istTime(new Date(r.updatedAt), new Date())} IST` : null };
    }
    if (r.status === "failed" && isEnginePause(results.get(step))) paused = r.error;
    if (r.status === "failed" && stoppedByLimit(r.error, film.limitInr)) allowMore = true;
  }
  const st = film.state;
  const working = st.changing === "drawing" || (st.reviewFrames && st.done.includes("voice") && !st.done.includes("look") && !st.gate);
  const chat = film.brief.style === "anything-3d" ? { messages: st.chat ?? [], pending: working ? st.notes : null } : undefined;
  return { ...(chat && { chat }), style: filmStyle(film.brief.style)?.label ?? "Unknown", limitInr: film.limitInr, usedInr, money: moneyLine(usedInr, film.limitInr), nextLimitInr: nextFilmLimit(film.limitInr, usedInr + Math.ceil((film.state.reloadUsd ?? 0) * rate), 100), steps: costByStep(film.state.rows, rate), running, paused, allowMore, memory: allowMore ? memoryNote(await lastFilmRunEnd(db, film.videoId), new Date(), "Allow more and run again") : null };
}

/** Signed links to the film's cover pictures, in time order; none when the folder is missing. */
async function coverStillUrls(videoId: string, sign: (rel: string) => string | null): Promise<string[]> {
  const names = await readdir(path.join(storageRoot(), "videos", videoId, "mango", "cover-stills")).catch(() => []);
  return coverStillFiles(names).flatMap((f) => sign(`videos/${videoId}/mango/cover-stills/${f}`) ?? []);
}

export async function loadVideoPage(db: pg.Pool, videoId: string): Promise<VideoPage | null> {
  const vr = await db.query("select id, topic, language, kind, format, status, created_at, style, caption_style from videos where id = $1", [videoId]);
  const v = vr.rows[0];
  if (!v) return null;
  const head: VideoHead = { id: v.id, topic: v.topic, language: v.language, kind: v.kind, format: v.format, status: v.status, createdAt: (v.created_at as Date).toISOString(), style: v.style ?? null, captionStyle: v.caption_style ?? null };
  const live = head.status === "active" || head.status === "waiting";
  const sign = await mediaSigner(db);

  const runsR = await db.query<{ id: string; name: string; status: RunStatus; retry_of: string | null; created_at: Date; updated_at: Date; result: unknown }>(
    "select id, name, status, retry_of, created_at, updated_at, result from stage_runs where video_id = $1 order by created_at, id",
    [videoId],
  );
  const byId = new Map(runsR.rows.map((r) => [r.id, r]));
  const newest = new Map<string, (typeof runsR.rows)[number]>();
  for (const r of runsR.rows) newest.set(r.name, r);
  const facts: Partial<Record<StageName, RunFact>> = {};
  const runStatus: Partial<Record<StageName, RunStatus>> = {};
  for (const [name, r] of newest) {
    if (!(STAGE_NAMES as readonly string[]).includes(name)) continue;
    let retries = 0;
    for (let p = r.retry_of ? byId.get(r.retry_of) : undefined; p && retries < 100; p = p.retry_of ? byId.get(p.retry_of) : undefined) retries++;
    const res = asObj(r.result);
    const err = r.status === "failed" ? (typeof res.plain === "string" ? res.plain : typeof res.error === "string" ? res.error : null) : null;
    facts[name as StageName] = { status: r.status, createdAt: r.created_at.getTime(), updatedAt: r.updated_at.getTime(), retryNumber: retries, error: err ? clip(redactLine(err)) : null, percent: num(res.percent) };
    runStatus[name as StageName] = r.status;
  }
  const draftRun = newest.get("draft");
  const suggestion = draftRun?.status === "succeeded" ? scriptSuggestion(draftRun.result) : null;

  const hasUpload = ((await db.query("select 1 from uploads where video_id = $1 and status <> 'upload_failed' limit 1", [videoId])).rowCount ?? 0) > 0;
  const uploadStatus = await uploadFor(db, videoId);
  const up = uploadStatus === "uploading"
    ? (await db.query<{ sent: string; total: string | null }>("select bytes_sent::text as sent, bytes_total::text as total from uploads where video_id = $1 order by created_at desc limit 1", [videoId])).rows[0]
    : undefined;
  const uploadPct = up && up.total !== null && Number(up.total) > 0 ? Math.min(100, Math.floor((Number(up.sent) / Number(up.total)) * 100)) : null;
  const cost = await latestContent(db, videoId, "cost_plan");
  const costBody = asObj(cost?.body);
  const costTotal = cost ? Number(asObj(costBody.quote).micro_usd) : NaN;
  const film = head.kind === "mango" ? await loadFilm(db, videoId) : null;
  const plan = stagePlan(head.kind, "short", { requireEvidence: false, ...(hasLookGate(film?.brief) && { film3d: true }) });
  const gates: Partial<Record<StageName, StageGate>> = {};
  for (const s of plan) {
    if (s.gateBefore) gates[s.stage] = { gate: s.gateBefore, when: "before" };
    else if (s.gateAfter) gates[s.stage] = { gate: s.gateAfter, when: "after" };
  }
  let openGate: GateId | null = null;
  if (live) {
    const next = await readNextAction(db, videoId, approvalReaders).catch(() => null);
    if (next?.kind === "wait_gate") openGate = next.gate;
  }
  // A film has its own times (filmPanel): the shared estimates mix in other kinds of video.
  const estimates = film ? {} : await stageEstimates(db);
  const cfg = await getEngineConfig(db);
  let stages = stageViews({ plan: plan.map((s) => s.stage), gates, openGate, runs: facts, estimates, maxTries: cfg.retryAttempts, now: Date.now() });
  if (film) {
    stages = stages.map((s) => {
      const step = s.stage as keyof typeof FILM_STEP_LABELS;
      if (!Object.hasOwn(FILM_STEP_LABELS, step)) return s;
      const running = s.state === "running" && facts[step]?.status === "running";
      // the film's first approval is of its plan, which uses the script gate
      const detail = s.detail.replace(/on the script$/, "on the plan").replace(/on the look$/, "on the test pictures");
      return { ...s, detail, label: FILM_STEP_LABELS[step], ...(running && { detail: `${FILM_STEP_VERBS[step]}${s.percent !== null ? ` about ${s.percent}%` : ""}` }) };
    });
  }
  const panel = film ? { ...(await filmPanel(db, film, facts, new Map([...newest].map(([name, r]) => [name, r.result])), live)), subject: await filmSubject(db, film, sign), downloads: filmDownloads(film.videoId, { status: runStatus.render, result: newest.get("render")?.result }, sign), objects: await filmNewObjects(film.videoId, { status: runStatus.render, result: newest.get("render")?.result }, sign) } : null;

  // Content. The script shown is the one the owner approved, else the newest draft.
  const body = async (kind: ContentKind) => latestContent(db, videoId, kind);
  const state = await approvalState(db, videoId, "script");
  let script: VideoPage["script"] = null;
  if (state.approved && state.versions.script) {
    const r = await db.query("select body, version from video_content where id = $1 and video_id = $2", [state.versions.script.id, videoId]);
    if (r.rows[0]) script = { body: r.rows[0].body, approved: true, version: r.rows[0].version };
  }
  if (!script) {
    const s = await body("script");
    if (s) script = { body: s.body, approved: false, version: s.version };
  }
  const [beats, evidence, titles, metadata, video] = await Promise.all([body("beats"), body("evidence"), body("titles"), body("metadata"), body("video")]);

  const spendR = await db.query<{ name: string; spent: string; held: string }>(
    `select sr.name, coalesce(sum(si.actual_micro_usd) filter (where si.status = 'done'), 0) as spent,
            coalesce(sum(si.reserved_micro_usd) filter (where si.status in ('pending','unknown')), 0) as held
       from stage_runs sr join spend_intents si on si.stage_run_id = sr.id where sr.video_id = $1 group by sr.name`,
    [videoId],
  );
  const rows = spendR.rows.map((r): SpendRow => ({ stage: r.name, spentMicroUsd: Number(r.spent), heldMicroUsd: Number(r.held) }));

  let qa: VideoPage["qa"] = null;
  const qaRun = [...runsR.rows].reverse().find((r) => r.name === "qa" && r.status === "succeeded");
  if (qaRun) {
    const res = asObj(qaRun.result);
    const files = Array.isArray(res.files) ? res.files.filter((f): f is string => typeof f === "string" && /^[\w.-]+\.png$/.test(f)) : [];
    const stills = files.map((f) => sign?.(`videos/${videoId}/${f}`) ?? null).filter((x): x is string => x !== null);
    qa = { findings: parseFindings(res.findings), stills };
  }

  const auditR = await db.query("select id::text as id, at, event, detail from audit_log where detail->>'videoId' = $1 order by id desc limit 50", [videoId]);
  const evR = await db.query("select at, type, payload from events where video_id = $1 order by id desc limit 100", [videoId]);
  const log: LogRow[] = [];
  for (const e of [...evR.rows].reverse()) {
    const time = logTime(e.at as Date);
    const p = asObj(e.payload);
    if (e.type === "log" && Array.isArray(p.lines)) for (const l of p.lines) log.push({ time, level: "info", text: `${typeof p.stage === "string" ? p.stage + ": " : ""}${String(l)}` });
    else if (EVENT_TEXT[e.type]) log.push({ time, level: e.type === "stage.failed" || e.type === "video.failed" ? "error" : e.type === "stage.needs_decision" || e.type === "gate.sent_back" ? "warn" : "info", text: `${typeof p.stage === "string" ? p.stage + " " : ""}${EVENT_TEXT[e.type]}` });
  }

  return {
    film: panel,
    versions: await loadVersions(db, videoId),
    head, engineUsage: (await engineUsageByStage(db, videoId).catch(() => [])).map((u) => ({ stage: u.stage, line: usageLine(u) })), ...(await engineSection(db, videoId)), frameReviewNote: null, stages, runStatus, hasUpload, uploadStatus, uploadPct, estimates, openGate, script, scriptSuggestion: suggestion,
    beats: beats?.body ?? null,
    evidence: evidence ? { body: evidence.body, fileSrc: sign?.(evidence.filePath) ?? null } : null,
    titles: titles?.body ?? null,
    metadata: metadata?.body ?? null,
    costPlan: cost?.body ?? null,
    costPlanTotalMicroUsd: Number.isFinite(costTotal) ? costTotal : null,
    spend: { totalMicroUsd: rows.reduce((a, r) => a + r.spentMicroUsd, 0), heldMicroUsd: rows.reduce((a, r) => a + r.heldMicroUsd, 0), rows },
    qa,
    videoSrc: video?.filePath ? (sign?.(video.filePath) ?? null) : null,
    coverStills: sign ? await coverStillUrls(videoId, sign) : [],
    posterSrc: qa?.stills[0] ?? null,
    audit: auditR.rows.map((r): AuditItem => ({ id: r.id, at: (r.at as Date).toISOString(), event: r.event, detail: asObj(r.detail) })),
    log,
  };
}

export interface VersionsView {
  /** The film this one is a language version of, else null. */
  of: { id: string; topic: string } | null;
  /** Language films already made from this one. `channelTitle` null: no channel yet, so no upload. */
  made: Array<{ id: string; lang: string; status: string; channelTitle: string | null }>;
  /** Languages asked for on this film that start when it is approved at its video gate. */
  waiting: Array<{ lang: string; channelTitle: string | null }>;
}

/** The language versions around one film: the main film it came from, the ones made from it, and the ones still waiting for approval. */
export async function loadVersions(db: pg.Pool, videoId: string): Promise<VersionsView> {
  const f = await loadFilm(db, videoId);
  if (!f) return { of: null, made: [], waiting: [] };
  const title = async (channelId: string | null): Promise<string | null> => {
    if (!channelId) return null;
    const r = await db.query<{ title: string }>("select title from youtube_channels where channel_id = $1 and status = 'connected'", [channelId]);
    return r.rows[0]?.title ?? null;
  };
  const src = f.sourceVideoId ? (await db.query<{ id: string; topic: string }>("select id, topic from videos where id = $1", [f.sourceVideoId])).rows[0] : undefined;
  const mr = await db.query<{ id: string; language: string; status: string; channel_id: string | null }>(
    "select v.id, v.language, v.status, v.channel_id from films f join videos v on v.id = f.video_id where f.source_video_id = $1 order by v.created_at, v.id",
    [videoId],
  );
  const made = [];
  for (const r of mr.rows) made.push({ id: r.id, lang: r.language, status: r.status, channelTitle: await title(r.channel_id) });
  const have = new Set(made.map((m) => m.lang));
  const waiting = [];
  if (!f.sourceVideoId) for (const a of f.also) if (!have.has(a.lang)) waiting.push({ lang: a.lang, channelTitle: await title(a.channelId) });
  return { of: src ? { id: src.id, topic: src.topic } : null, made, waiting };
}
