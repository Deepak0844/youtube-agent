import { isCartoonWorld, isOpen3d } from "@/server/core/film-form";
import { parseFindings, redrawPrompt, reviewPrompt, type Finding } from "./review";
import type { EngineUsage } from "@/server/db/engine-runs";
import { minTurnsFor } from "./ladder";
import type { EngineSession } from "@/server/engine/args";
import { KnownFailure } from "@/server/core/paid-call";
import { castTask } from "./cast";
import { shapeProblems, SIDECAR } from "./shape-check";
import { ANIMI_PROMPTS } from "@/server/animi/prompts";
import { isAnimiStyle } from "@/server/animi/jobs";
import { briefText, PROMPTS as MANGO_PROMPTS, type FilmBrief } from "./prompts";
import type { FilmSeed } from "@/server/db/films";
import { parseLabels, translationProblems } from "./translation-check";
import { parseLines, type FilmLine, type Voiced } from "./voice";
import type { Subject } from "@/server/models/subject";

// The order of a film: research and treatment (owner), voice, sample frames (owner, only if asked for), build, render and
// check, one fix round. All AI steps are one session, as the terminal's film was (plan 2026-11-30, option A). Everything it
// touches is handed in, and its whole progress is one plain record that is saved after every change, so a film continues
// where it stopped.

export type AiStep = "treatment" | "look" | "build" | "review" | "fix" | "change";
export interface AiRequest {
  step: AiStep;
  prompt: string;
  session: EngineSession;
  /** Which read-only files it gets: the treatment's (no demo), or all of the film's. */
  seed: "treatment" | "film" | "review";
  /** Claude's built-in web search: the research and treatment step only. */
  search: boolean;
  inputs: Record<string, string>;
  keepWork: boolean;
}
/** `reloadUsd`: what reopening the run's saved chat can cost, as of its last reply. */
export type AiOutcome = { reloadUsd?: number } & (
  | { ok: true; usd: number; usage: EngineUsage; turns: number; text?: string }
  | { ok: false; limit: true; resumeAt: Date; usd: number; usage?: EngineUsage; turns?: number }
  | { ok: false; limit: false; message: string; noSession?: boolean; notStarted?: boolean; usd: number; usage?: EngineUsage; turns?: number });

export interface FilmDeps {
  ai(r: AiRequest): Promise<AiOutcome>;
  /** A file the AI wrote (path relative to its work folder), or null. */
  readWork(rel: string): Promise<string | null>;
  voice(lines: FilmLine[]): Promise<Voiced>;
  /** A language version only: what its main film was approved with. */
  seed?: FilmSeed | null;
  /** A language version only: puts the main film's facts, plan and sidecar into film/ once its lines are translated. */
  useSeed?(): Promise<void>;
  /** A language version only: brings the main film's drawing over, and moves its time and labels to the new voice (no AI). */
  retime?(durations: Record<string, number>): Promise<void>;
  /** Draws the sample frames for the owner to look at; returns their files. */
  frames(times: number[]): Promise<string[]>;
  /** An Anything in 3D film: the kit it really draws with (a language version keeps its main film's). */
  kit?: 1 | 2;
  /** `warnings` are for the owner only: they never start a fix round. */
  render(): Promise<{ finalPath: string; failures: string[]; warnings?: string[] }>;
  /** Draws the director check's pictures (all lines, or only these); false when they cannot be made. */
  reviewSheet?(durations: Record<string, number>, only?: string[]): Promise<boolean>;
  /** Anything in 3D only: a free look at the page's own text for a page that bypasses the kit. */
  kitBypass?(): Promise<Finding | null>;
  /** Anything in 3D kit 2: the owner's subject pick, told to every new drawing session. */
  subject?: Subject | null;
  /** Anything in 3D kit 2 with a picked model: why the drawing did not use it, or null. Runs after the look and the build. */
  subjectCheck?(): Promise<string | null>;
  save(state: FilmState): Promise<void>;
  now(): number;
  newId(): string;
}

/** The price (US dollars) of writing a saved chat into the cache again, over which a drawing run starts a new session. About 100k tokens. */
export const BIG_CHAT_USD = 0.4;
const DRAWING_STEPS: readonly AiStep[] = ["look", "build", "fix", "change"];
export type Gate = "treatment" | "look";
export interface ReportRow { step: string; minutes: number; turns: number; input: number; output: number; cacheRead: number; cacheWrite: number; usd: number }
export interface FilmState {
  brief: FilmBrief;
  /** The shape problems (ladder or story) a repair run is working on. Set only while that run is open, so a stopped repair resumes as a repair. */
  shapeFix?: string[];
  done: Array<"treatment" | "voice" | "look" | "build" | "retime" | "render">;
  gate: { id: Gate; files: string[] } | null;
  /** The owner's words for the next run. */
  notes: string | null;
  /** The film's AI session: the research's, then the drawing's. */
  session?: string;
  /** The drawing runs have their own session: the research conversation is not carried into every drawing reply. */
  drawing?: true;
  /** The id of the last send-back whose note was given to the AI, so each one is applied once. */
  appliedSendBack?: string;
  /** The same for the test pictures of a 3D film. */
  appliedLookSendBack?: string;
  /** Stop at three sample frames before the build. Off by default. */
  reviewFrames: boolean;
  /** Anything in 3D: the kit version the film started with (2 = bright look, models, action). Absent: an older film, kit 1. */
  kit?: 2;
  /** The step whose run was started and has not finished: its session is continued. */
  open: AiStep | null;
  voice: { durations: Record<string, number>; words: Voiced["words"] } | null;
  checks: string[] | null;
  fixed: boolean;
  /** What the owner should check before publishing (a downloaded file with an unclear source). */
  warnings?: string[];
  /** A finished film sent back: the note is still to be applied, or applied and waiting for its render. */
  changing?: "drawing" | "rendering";
  /** The id of the last such send-back, so each one is applied once. */
  appliedVideoSendBack?: string;
  /** What the owner asked after seeing pictures or the video, and what the AI said it did. */
  chat?: Array<{ gate: "look" | "video"; note: string; reply: string }>;
  /** The director check: done once a film. `open` is what it still found wrong. */
  review?: { stage: "checking" | "redraw" | "rechecking" | "done"; checked: boolean; open: Finding[] };
  /** The subject model check failed on this step's drawing. While `recheck`, Retry checks the same drawing again (free);
   *  after a second failure Retry draws again (paid). */
  subjectFail?: { step: "look" | "build"; recheck: boolean };
  finalPath: string | null;
  spentUsd: number;
  /** What reopening the film's saved chat can cost: its size at the last reply, priced as a fresh cache write. */
  reloadUsd?: number;
  rows: ReportRow[];
}
export const newFilmState = (brief: FilmBrief, o: { reviewFrames?: boolean } = {}): FilmState => ({ brief, done: [], gate: null, notes: null, reviewFrames: o.reviewFrames ?? false, open: null, voice: null, checks: null, fixed: false, finalPath: null, spentUsd: 0, rows: [], ...(isOpen3d(brief.style) && { kit: 2 as const }) });

export type FilmOutcome =
  | { status: "waiting"; gate: Gate; files: string[] }
  | { status: "paused"; until: Date }
  | { status: "failed"; message: string }
  | { status: "done"; finalPath: string; failures: string[] };

class Stop extends Error {
  constructor(readonly outcome: FilmOutcome) { super("stop"); }
}

export async function runFilm(deps: FilmDeps, s: FilmState, decision?: { approve: true } | { notes: string } | { change: string }): Promise<FilmOutcome> {
  if ("sessions" in s) return { status: "failed", message: "This film was started before the one-session change and cannot be continued. Start a new one." };
  if (decision && "change" in decision) {
    if (!s.done.includes("render")) throw new Error("only a finished film can be changed");
    s.notes = decision.change.slice(0, 4000);
    s.changing = "drawing";
    s.done = s.done.filter((x) => x !== "render");
    s.checks = null;
    s.finalPath = null;
    s.fixed = false;
    await deps.save(s);
  } else if (decision) {
    if (!s.gate) throw new Error("nothing is waiting for an answer");
    if ("approve" in decision) {
      s.done.push(s.gate.id);
      s.notes = null;
    } else {
      s.notes = decision.notes.slice(0, 4000);
      // The owner's redraw is not checked again, and the old faults are not shown beside it.
      if (s.gate.id === "look" && s.review) s.review = { stage: "done", checked: false, open: [] };
    }
    s.gate = null;
    await deps.save(s);
  }
  if (s.gate) return { status: "waiting", gate: s.gate.id, files: s.gate.files };
  // A stop-motion film is asked in its own words, and has no sample-frame step.
  const animi = isAnimiStyle(s.brief.style);
  const PROMPTS = animi ? ANIMI_PROMPTS : MANGO_PROMPTS;

  const inputs = (): Record<string, string> => ({
    "brief.md": briefText(s.brief),
    ...(s.voice ? { "durations.json": JSON.stringify(s.voice.durations), "words.json": JSON.stringify(s.voice.words) } : {}),
    ...(s.brief.source && deps.seed ? { "source-lines.json": JSON.stringify(deps.seed.lines), "source-texts.json": JSON.stringify(deps.seed.texts), "source-treatment.md": deps.seed.treatment } : {}),
    ...(s.brief.series ? { "series.md": s.brief.series.story } : {}),
    ...(s.notes ? { "notes.md": s.notes } : {}),
    ...(s.checks?.length ? { "checks.md": s.checks.map((c) => `- ${c}`).join("\n") } : {}),
  });

  /** One AI run in the film's session: the first one starts it, every later one continues it. */
  const ai = async (step: AiStep, task: string, o: { search?: boolean; optional?: boolean } = {}) => {
    // A big saved chat (mostly the pictures it looked at) costs more to reopen than a new session costs to start: the page, the
    // notes and the pictures are all files, so a new session reads them again and takes a fresh still. Anything in 3D drawing only.
    const fresh = s.session !== undefined && isOpen3d(s.brief.style) && (deps.kit ?? s.kit) === 2 && DRAWING_STEPS.includes(step) && (s.reloadUsd ?? 0) > BIG_CHAT_USD;
    if (fresh) {
      delete s.session;
      delete s.reloadUsd; // the new chat is small: the old figure no longer holds
    }
    const resume = s.session !== undefined;
    const session = { id: s.session ?? deps.newId(), resume };
    const interrupted = s.open === step;
    s.session = session.id;
    s.open = step;
    await deps.save(s);
    const from = deps.now();
    // A new session after the plan (the old one was lost) has not read how this app works: it is told first.
    const asked = !resume && step !== "treatment" ? `${animi ? ANIMI_PROMPTS.here() : MANGO_PROMPTS.here(s.brief.style, deps.kit ?? s.kit, deps.subject)}\n\n${PROMPTS.reread}\n\n${fresh ? `${MANGO_PROMPTS.handoff}\n\n` : ""}${task}` : task;
    // Only the film's first run starts from an empty folder: every later one needs the files the earlier runs wrote.
    const r = await deps.ai({ step, prompt: interrupted && resume ? PROMPTS.resume(task) : asked, session, seed: step === "treatment" ? "treatment" : "film", search: o.search ?? step === "treatment", inputs: inputs(), keepWork: resume || step !== "treatment" });
    // Refused before anything started (the film is over its limit): nothing changed, so the open step and its session stay
    // as they were and the next try still carries on where the cut-off run stopped.
    if (!r.ok && !r.limit && r.notStarted) {
      if (!resume) delete s.session;
      s.open = interrupted ? step : null;
      await deps.save(s);
      if (o.optional) return;
      throw new Stop({ status: "failed", message: r.message });
    }
    s.spentUsd += r.usd;
    if (r.reloadUsd !== undefined) s.reloadUsd = r.reloadUsd;
    const u = r.usage; // a stopped run reports what it used too
    s.rows.push({ step, minutes: (deps.now() - from) / 60_000, turns: r.turns ?? 0, input: u?.inputTokens ?? 0, output: u?.outputTokens ?? 0, cacheRead: u?.cacheReadTokens ?? 0, cacheWrite: u?.cacheCreationTokens ?? 0, usd: r.usd });
    if (!r.ok) {
      if (!r.limit) {
        s.open = null;
        // Claude saves the session even for a run cut off part way (limit, time, error): only when it says the session is gone
        // does the next try start a new one. Keeping it means Retry does not pay for the research again.
        // A first run with no turn and no usage never reached Claude, so it saved no session either.
        if (r.noSession || (!resume && !r.turns && !r.usage)) delete s.session;
        await deps.save(s);
        throw new Stop({ status: "failed", message: r.message });
      }
      await deps.save(s);
      throw new Stop({ status: "paused", until: r.resumeAt });
    }
    s.open = null;
    // The notes of these two steps are always the owner's answer to something seen.
    if (s.notes && (step === "look" || step === "change")) s.chat = [...(s.chat ?? []), { gate: step === "look" ? "look" as const : "video" as const, note: s.notes, reply: (r.text ?? "").trim().slice(0, 1000) }].slice(-30);
    await deps.save(s);
  };
  const need = async (rel: string): Promise<string> => {
    const text = await deps.readWork(rel);
    if (!text) throw new Stop({ status: "failed", message: `The AI did not write ${rel}.` });
    return text;
  };
  const wait = async (id: Gate, files: string[]) => {
    s.gate = { id, files };
    await deps.save(s);
    throw new Stop({ status: "waiting", gate: id, files });
  };
  /** The first drawing run starts its own session from the approved files. A film that already drew in its old session (saved
   *  before this rule, or cut off part way) carries on in it. */
  const drawingSession = async (step: "look" | "build") => {
    if (isOpen3d(s.brief.style) || s.drawing || s.open === step || s.done.includes("look")) return;
    delete s.session;
    s.drawing = true;
    await deps.save(s);
  };
  /** One look by a fresh AI, outside the film's session. Anything that goes wrong means "not checked", never a failed film. */
  const judge = async (only?: string[]): Promise<Finding[] | null> => {
    const drawn = await deps.reviewSheet!(s.voice!.durations, only);
    if (!drawn) return null;
    const from = deps.now();
    const r = await deps.ai({ step: "review", prompt: reviewPrompt(s.brief.topic, s.brief.style), session: { id: deps.newId(), resume: false }, seed: "review", search: false, inputs: {}, keepWork: false });
    s.spentUsd += r.usd;
    const u = r.usage;
    if (r.usd || u) s.rows.push({ step: "review", minutes: (deps.now() - from) / 60_000, turns: r.turns ?? 0, input: u?.inputTokens ?? 0, output: u?.outputTokens ?? 0, cacheRead: u?.cacheReadTokens ?? 0, cacheWrite: u?.cacheCreationTokens ?? 0, usd: r.usd });
    return r.ok ? parseFindings(r.text) : null;
  };
  /** A drawing run, then the director check with at most one redraw and one second look. The stage is saved before each
   *  run, so a restart never repeats a check, and a paused redraw carries on without drawing the film again. */
  const drawAndReview = async (step: "look" | "build", task: string) => {
    if (!s.review || s.review.stage === "done") await ai(step, task);
    if (!deps.reviewSheet || !(isCartoonWorld(s.brief.style) || isOpen3d(s.brief.style)) || s.review?.stage === "done") return;
    const done = async (checked: boolean, open: Finding[]) => {
      s.review = { stage: "done", checked, open };
      await deps.save(s);
    };
    const at = async (stage: "checking" | "redraw" | "rechecking", open: Finding[]) => {
      s.review = { stage, checked: false, open };
      await deps.save(s);
    };
    // Found still checking: that run's end was never seen, and it is not run again.
    if (s.review?.stage === "checking") return done(false, []);
    if (s.review?.stage === "rechecking") return done(true, s.review.open);
    if (!s.review) {
      await at("checking", []);
      const bypass = isOpen3d(s.brief.style) && deps.kitBypass ? await deps.kitBypass() : null;
      if (bypass) {
        await at("redraw", [bypass]);
      } else {
        const looked = await judge();
        if (!looked?.length) return done(looked !== null, []);
        await at("redraw", looked);
      }
    }
    const found = s.review!.open;
    const before = s.rows.length;
    await ai(step, redrawPrompt(found), { optional: true });
    if (s.rows.length === before) return done(true, found); // no room for the redraw: the faults are shown instead
    await at("rechecking", found);
    const again = found.some((f) => f.line === "kit") && deps.kitBypass ? await deps.kitBypass() : null;
    const lines = [...new Set(found.filter((f) => f.line !== "kit").map((f) => f.line))];
    const left = await judge(lines.length ? lines : undefined); // always look at the pictures, including after a kit redraw
    const visual = left ?? found.filter((f) => f.line !== "kit");
    await done(true, [...(again ? [again] : []), ...visual]);
  };
  /** True when this Retry only checks the same drawing again: the drawing run is skipped. */
  const recheckOnly = (step: "look" | "build") => s.subjectFail?.step === step && s.subjectFail.recheck;
  /** The app's own check that the drawing used the picked model. A first failure stops the step and Retry checks the
   *  same drawing again, free; a second failure on that drawing makes the next Retry draw again, which is paid. */
  const checkSubject = async (step: "look" | "build") => {
    const problem = deps.subjectCheck ? await deps.subjectCheck() : null;
    if (!problem) {
      if (s.subjectFail) {
        delete s.subjectFail;
        await deps.save(s);
      }
      return;
    }
    const again = recheckOnly(step);
    s.subjectFail = { step, recheck: !again };
    if (again) delete s.review;
    await deps.save(s);
    throw new Stop({ status: "failed", message: again ? `${problem} It failed again on the same drawing, so Retry now redraws this step with the AI, which costs money.` : `${problem} Retry checks the same drawing again, free.` });
  };
  const finish = async (step: FilmState["done"][number]) => {
    s.done.push(step);
    await deps.save(s);
  };
  const render = async () => {
    const from = deps.now();
    const r = await deps.render();
    s.rows.push({ step: "render and check", minutes: (deps.now() - from) / 60_000, turns: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: 0 });
    s.checks = r.failures;
    s.finalPath = r.finalPath;
    if (r.warnings?.length) s.warnings = r.warnings;
    else delete s.warnings;
    await deps.save(s);
  };

  // A language version has the main film's pictures: it translates the narration and labels, voices them, and moves the
  // main film's time to the new voice. It never researches, never draws, and has no fix round (the voice set the length).
  const version = s.brief.source ? s.brief.source : null;
  if (version && !deps.seed) return { status: "failed", message: "This language film has no plan to start from. Start it again from its main film." };

  /** What a series part's drawing runs are also told. */
  const cast = s.brief.series ? castTask(s.brief.series.role) : "";

  try {
    if (version && !s.done.includes("treatment")) {
      const seed = deps.seed!;
      const check = async (): Promise<string[]> => {
        const labels = parseLabels(await need("film/labels.json"));
        if (!labels) return ["film/labels.json must be an object of label id to words, each at most 200 characters."];
        return translationProblems(parseLines(JSON.stringify(seed.lines)), parseLines(await need("film/lines.json")), seed.texts, labels);
      };
      await ai("treatment", MANGO_PROMPTS.translate(s.brief), { search: false });
      let problems = await check();
      if (problems.length) {
        await ai("treatment", MANGO_PROMPTS.translateFix(problems), { search: false });
        problems = await check();
      }
      if (problems.length) throw new Stop({ status: "failed", message: problems.join(" ").slice(0, 900) });
      await deps.useSeed!();
      await wait("treatment", ["film/FACTS.md", "film/TREATMENT.md", "film/lines.json", "film/labels.json"]);
    }
    if (!version && !s.done.includes("treatment")) {
      // s.shapeFix is set once the plan has failed its shape check (a repair is open or failed): Retry repairs again, at most one
      // repair per try, and never researches again.
      if (!s.shapeFix) {
        await ai("treatment", PROMPTS.treatment(s.brief.style, s.brief));
        await need("film/FACTS.md");
        await need("film/TREATMENT.md");
        parseLines(await need("film/lines.json"));
      }
      const files = ["film/FACTS.md", "film/TREATMENT.md", "film/lines.json"];
      const shape = s.brief.shape && s.brief.shape !== "explain" ? s.brief.shape : null;
      if (shape) {
        const check = async (): Promise<string[]> => shapeProblems(shape, await deps.readWork(SIDECAR[shape]), parseLines(await need("film/lines.json")), s.brief.hook, minTurnsFor(s.brief.seconds[1]));
        // A repair cut off part way (s.open) carries on with its list; any other try checks the plan again, so a Retry never
        // pays for a repair against problems that are already gone or changed.
        let problems = s.shapeFix && s.open === "treatment" ? s.shapeFix : await check();
        if (problems.length) {
          s.shapeFix = problems;
          await deps.save(s);
          await ai("treatment", PROMPTS.shapeFix(problems, SIDECAR[shape]));
          problems = await check();
        }
        if (problems.length) s.shapeFix = problems;
        else delete s.shapeFix;
        await deps.save(s);
        if (problems.length) throw new Stop({ status: "failed", message: problems.join(" ") });
        files.push(SIDECAR[shape]);
      }
      await wait("treatment", files);
    }
    if (!s.done.includes("voice")) {
      const v = await deps.voice(parseLines(await need("film/lines.json")));
      s.voice = { durations: v.durations, words: v.words };
      await finish("voice");
    }
    if (version && !s.done.includes("retime")) {
      await deps.retime!(s.voice!.durations);
      await finish("retime");
    }
    if (s.reviewFrames && !animi && !version && !s.done.includes("look")) {
      await drawingSession("look");
      if (!recheckOnly("look")) await drawAndReview("look", PROMPTS.look(s.brief.style, s.brief.shape) + cast);
      await checkSubject("look");
      let times: unknown;
      try { times = JSON.parse(await need("film/FRAMES.json")); } catch (e) { if (e instanceof Stop) throw e; }
      if (!Array.isArray(times) || times.length < 1 || times.length > 6 || !times.every((t) => typeof t === "number" && t >= 0 && t <= 600)) throw new Stop({ status: "failed", message: "film/FRAMES.json must list 1 to 6 times in seconds." });
      await wait("look", await deps.frames(times as number[]));
    }
    if (!version && !s.done.includes("build")) {
      await drawingSession("build");
      // A film with test pictures was checked before the owner saw them.
      const build = PROMPTS.build(s.reviewFrames, s.brief.style, s.brief.shape) + cast;
      if (recheckOnly("build")) {
        // Retry after a failed subject check: the same drawing is checked again below, nothing is drawn.
      } else if (s.reviewFrames) {
        await ai("build", build);
        if (isOpen3d(s.brief.style) && deps.kitBypass) {
          const bypass = await deps.kitBypass();
          if (bypass) {
            await ai("build", redrawPrompt([bypass]), { optional: true });
            const still = await deps.kitBypass();
            const open = (s.review?.open ?? []).filter((f) => f.line !== "kit");
            s.review = { stage: "done", checked: true, open: still ? [...open, still] : open };
            await deps.save(s);
          }
        }
      } else await drawAndReview("build", build);
      await checkSubject("build");
      await finish("build");
    }
    if (s.changing === "drawing") {
      await ai("change", MANGO_PROMPTS.change() + cast);
      s.changing = "rendering";
      await deps.save(s);
    }
    if (!s.done.includes("render")) {
      if (s.checks === null) await render();
      if (s.checks!.length > 0 && !s.fixed && !version) {
        await ai("fix", PROMPTS.fix() + cast);
        s.fixed = true;
        await deps.save(s);
        await render();
      }
      if (s.changing) {
        delete s.changing;
        s.notes = null;
      }
      await finish("render");
    }
    return { status: "done", finalPath: s.finalPath!, failures: s.checks ?? [] };
  } catch (e) {
    if (e instanceof Stop) return e.outcome;
    if (e instanceof KnownFailure) return { status: "failed", message: e.message };
    throw e;
  }
}

/** The terminal film this engine is measured against: its saved session ($1.78) and its 4 searches. */
const BAR = { minutes: 24, usd: 1.83 };

export function report(s: FilmState, rate: number): string {
  const inr = (usd: number) => `₹${Math.round(usd * rate)}`;
  const minutes = s.rows.reduce((a, r) => a + r.minutes, 0);
  return [
    `# ${s.brief.topic}`,
    "",
    "| Step | Minutes | Replies | Input | Written | Re-read | New memory | Cost |",
    "|---|---|---|---|---|---|---|---|",
    ...s.rows.map((r) => `| ${r.step} | ${r.minutes.toFixed(1)} | ${r.turns} | ${r.input} | ${r.output} | ${r.cacheRead} | ${r.cacheWrite} | ${inr(r.usd)} |`),
    `| **Total** | **${minutes.toFixed(1)}** | | | | | | **${inr(s.spentUsd)}** |`,
    "",
    `Terminal film: ${BAR.minutes} min, ${inr(BAR.usd)} with its 4 searches. Target: close to it; up to ₹200 counts as close. Cost is list price at ₹${rate} a dollar; your approval waits are not counted.`,
    ...(s.checks?.length ? ["", "Checks still failing:", ...s.checks.map((c) => `- ${c}`)] : []),
  ].join("\n");
}
