import { createHash } from "node:crypto";
import { copyFile, lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type pg from "pg";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { hasLookGate, isCartoonWorld, isOpen3d } from "@/server/core/film-form";
import { loadFilm, type FilmRow } from "@/server/db/films";
import { approvedLook, approvedScript } from "@/server/db/stage-content";
import { EngineLimitError } from "@/server/engine/limit";
import { safeWorkPath } from "@/server/engine/mcp/work-paths";
import { copyRegular, openRegular } from "@/server/storage/regular-file";
import type { ChildRegistry } from "@/server/render/child";
import { filmScript } from "@/server/mango/content";
import { labelsSection, parseLabels } from "@/server/mango/translation-check";
import { filmDeps, type FilmWiring, type FilmWiringArgs } from "@/server/mango/deps";
import { OBJECT_NAME } from "@/server/mango/model-file";
import { runFilm, type FilmDeps, type FilmOutcome } from "@/server/mango/steps";
import { parseLines, type FilmLine } from "@/server/mango/voice";
import { videoIdOf, type AttemptHandler, type StageOutput } from "./attempt";
import type { StageDeps } from "./deps";

// The stages of a Mango film made from the app. `draft` is the research and the plan; it ends where the owner has to
// approve. A 3D film then has `look`: voice and test pictures, which the owner approves too. `render` runs only on what
// the owner approved: (voice,) drawing, sound, render and the one fix round. All run the same film steps (server/mango/steps.ts), whose saved state says what is left, so a repeated job asks for
// nothing that is done.

export interface FilmStageDeps {
  db: pg.Pool;
  root: string;
  stage: StageDeps;
  childRegistry?: ChildRegistry;
  /** Tests only: a stand-in Claude and work folder, a stand-in renderer and listener, or whole stand-in steps. */
  engine?: FilmWiringArgs["engine"];
  renderer?: FilmWiringArgs["renderer"];
  transcriber?: FilmWiringArgs["transcriber"];
  override?(wiring: FilmWiring): Partial<Pick<FilmDeps, "voice" | "render">>;
}

async function filmOf(deps: FilmStageDeps, ctx: StageContext): Promise<FilmRow> {
  const film = await loadFilm(deps.db, videoIdOf(ctx));
  // SAFETY: only the New video form makes a film row; without one nothing is run (it would spend money).
  if (!film) throw new KnownFailure("This video was not made from the New video form, so nothing is done with it.");
  return film;
}

async function wire(deps: FilmStageDeps, ctx: StageContext, film: FilmRow, approvedLines?: FilmLine[]): Promise<{ wiring: FilmWiring; steps: FilmDeps }> {
  const wiring = await filmDeps({ db: deps.db, ctx, root: deps.root, film, stage: deps.stage, ...(deps.childRegistry && { childRegistry: deps.childRegistry }), ...(deps.engine && { engine: deps.engine }), ...(deps.renderer && { renderer: deps.renderer }), ...(deps.transcriber && { transcriber: deps.transcriber }), ...(approvedLines && { approvedLines }) });
  return { wiring, steps: { ...wiring, ...deps.override?.(wiring) } };
}

/** A paused or failed film ends the stage the way the worker expects. */
function stopped(outcome: FilmOutcome, ctx: StageContext): void {
  ctx.signal.throwIfAborted();
  if (outcome.status === "paused") throw new EngineLimitError(outcome.until);
  if (outcome.status === "failed") throw new KnownFailure(outcome.message);
}

export function filmDraftAttempt(deps: FilmStageDeps): AttemptHandler {
  return async (ctx) => {
    const film = await filmOf(deps, ctx);
    const { state } = film;
    // The film steps would go on to voice and draw: an approved plan is never redone from here.
    if (state.done.includes("treatment")) throw new KnownFailure("This film's plan is already approved and cannot be redone.");
    const { wiring, steps } = await wire(deps, ctx, film);
    let decision: { notes: string } | undefined;
    if (state.gate?.id === "treatment") {
      const r = await deps.db.query<{ id: string; note: string }>("select id::text as id, note from approvals where video_id = $1 and gate = 'script' and decision = 'sent_back' order by seq desc limit 1", [film.videoId]);
      const back = r.rows[0];
      if (back && back.id !== state.appliedSendBack) {
        state.appliedSendBack = back.id; // saved by the same write that takes the note, so it is taken once
        decision = { notes: back.note };
      }
    }
    const outcome = await runFilm(steps, state, decision);
    stopped(outcome, ctx);
    if (outcome.status !== "waiting" || outcome.gate !== "treatment") throw new KnownFailure("The film's plan is not ready for approval.");

    const read = async (rel: string) => {
      const text = await wiring.readWork(rel);
      if (!text) throw new KnownFailure(`The film's ${rel} is missing.`);
      return text;
    };
    const lines = parseLines(await read("film/lines.json"));
    // A language version's labels are part of the plan the owner approves.
    const labels = film.brief.source ? parseLabels(await read("film/labels.json")) : null;
    if (film.brief.source && !labels) throw new KnownFailure("The film's translated labels are not right.");
    const treatment = labels ? `${await read("film/TREATMENT.md")}\n\n${labelsSection(labels)}` : await read("film/TREATMENT.md");
    const script = filmScript(film.brief.topic, lines, treatment, await read("film/FACTS.md"), state.appliedSendBack ?? null);
    return {
      files: [],
      content: [
        { kind: "script", body: script },
        { kind: "beats", body: { beats: script.beats } },
        { kind: "evidence", body: { claims: script.evidence } },
      ],
      result: { lines: lines.length, claims: script.evidence.length, skippedFacts: script.skippedFacts.length },
    };
  };
}

/**
 * The approved plan is put back over whatever is in the folders. The work folder is restored from the saved film FIRST:
 * writing these files into an empty one would make it look restored, and the drawing code would be lost.
 */
async function putApproved(wiring: FilmWiring, files: ReadonlyArray<readonly [string, string]>): Promise<void> {
  await wiring.restoreWork();
  for (const base of [path.join(wiring.workDir, "film"), wiring.filmDir]) {
    await mkdir(base, { recursive: true });
    if (!(await lstat(base)).isDirectory()) throw new KnownFailure("The film folder is not a plain folder.");
    for (const [name, text] of files) {
      const to = safeWorkPath(base, name);
      if (!to) throw new KnownFailure("The film folder cannot be written.");
      await rm(to, { recursive: true, force: true }); // a link or a folder in the way is removed, never written through
      await writeFile(to, text, { flag: "wx" });
    }
  }
}

/** The finished film and its papers, from the film's own folder to this attempt's. The media route serves no file without an ending. */
const OUTPUTS = [["final.mp4", "final.mp4"], ["poster.jpg", "poster.jpg"], ["subtitles.srt", "subtitles.srt"], ["CREDITS", "CREDITS.txt"]] as const;

/** The approved plan, put back over the film's folders, with the steps wired to speak only its lines. */
async function onApprovedPlan(deps: FilmStageDeps, ctx: StageContext, film: FilmRow, script: Record<string, unknown>): Promise<{ wiring: FilmWiring; steps: FilmDeps }> {
  const { lines: approvedList, treatment, facts } = script;
  const lines = parseLines(JSON.stringify(approvedList ?? null));
  if (typeof treatment !== "string" || typeof facts !== "string") throw new KnownFailure("The approved plan is incomplete. Send it back for a new one.");
  const wired = await wire(deps, ctx, film, lines);
  await putApproved(wired.wiring, [["lines.json", JSON.stringify(lines, null, 1)], ["TREATMENT.md", treatment], ["FACTS.md", facts]]);
  return wired;
}

/** The objects this film builds itself: its obj_<name>.py files, as the film was last drawn. */
async function filmObjects(filmDir: string): Promise<string[]> {
  const entries = await readdir(filmDir, { withFileTypes: true });
  return entries.flatMap((e) => {
    const name = /^obj_(.+)\.py$/.exec(e.name)?.[1];
    return e.isFile() && name && OBJECT_NAME.test(name) ? [name] : [];
  }).sort();
}

async function fileBytes(file: string): Promise<Buffer> {
  const fh = await openRegular(file);
  try {
    return await fh.readFile();
  } finally {
    await fh.close();
  }
}

/**
 * Each new object's model file, picture and facts, made again from the finished film's own files, so that what the owner
 * can keep is what the film shows. An object that cannot be made into a file is left out; the film stands without it.
 */
async function objectFiles(wiring: FilmWiring, ctx: StageContext): Promise<{ files: string[]; objects: string[] }> {
  const files: string[] = [];
  const objects: string[] = [];
  for (const name of await filmObjects(wiring.filmDir)) {
    if (!wiring.object) break;
    try {
      await wiring.object(name);
      const made = ["glb", "jpg", "json"].map((ext) => ({ from: path.join(wiring.filmDir, "objects3d", `${name}.${ext}`), to: `object-${name}.${ext}` }));
      for (const m of made) await copyRegular(m.from, path.join(ctx.attemptDir, m.to), 4 * 1024 * 1024);
      files.push(...made.map((m) => m.to));
      objects.push(name);
    } catch (e) {
      ctx.signal.throwIfAborted();
      if (!(e instanceof KnownFailure)) throw e;
      ctx.log(`the object ${name} cannot be kept: ${e.message}`);
    }
  }
  return { files, objects };
}

/** The code behind the test pictures: film.py as the AI left it, or every .js file the AI wrote for a browser cartoon film. */
/** A free-form film's look: every file the AI wrote (the app's own files are not in the list). */
export async function openLookCode(filmDir: string): Promise<Array<string | Buffer>> {
  const names = await readFile(path.join(filmDir, ".synced.json"), "utf8").then((t) => (JSON.parse(t) as string[]).sort(), () => []);
  return (await Promise.all(names.map(async (n) => [`\0${n}\0`, await fileBytes(path.join(filmDir, n))]))).flat();
}

async function lookCode(wiring: FilmWiring, cartoon: boolean): Promise<Array<string | Buffer>> {
  if (!cartoon) return [(await wiring.readWork("film/film.py")) ?? ""];
  // world3d is the app's own kit, written anew before every job
  const names = (await readdir(wiring.filmDir, { withFileTypes: true, recursive: true }))
    .filter((e) => e.isFile() && e.name.endsWith(".js"))
    .map((e) => path.relative(wiring.filmDir, path.join(e.parentPath, e.name)))
    .filter((n) => !n.startsWith(`world3d${path.sep}`))
    .sort();
  return (await Promise.all(names.map(async (n) => [`\0${n}\0`, await fileBytes(path.join(wiring.filmDir, n))]))).flat();
}

/** A 3D film's test pictures: voice, then the drawing code and 1 to 6 frames of it, which the owner approves before the long render. */
export function filmLookAttempt(deps: FilmStageDeps): AttemptHandler {
  return async (ctx) => {
    const videoId = videoIdOf(ctx);
    const approved = await approvedScript(deps.db, videoId);
    if (!approved.ok) throw new KnownFailure(approved.reason);
    const film = await filmOf(deps, ctx);
    const { state } = film;
    if (!hasLookGate(film.brief)) throw new KnownFailure("Only a 3D film has test pictures.");
    if (state.done.includes("look")) throw new KnownFailure("This film's test pictures are already approved and cannot be redone.");
    const waiting = state.gate?.id === "treatment";
    if (!waiting && !state.done.includes("treatment")) throw new KnownFailure("The film's plan is not finished.");

    const { wiring, steps } = await onApprovedPlan(deps, ctx, film, approved.script);
    state.reviewFrames = true;
    let decision: { approve: true } | { notes: string } | undefined = waiting ? { approve: true } : undefined;
    if (state.gate?.id === "look") {
      const back = (await deps.db.query<{ id: string; note: string }>("select id::text as id, note from approvals where video_id = $1 and gate = 'look' and decision = 'sent_back' order by seq desc limit 1", [videoId])).rows[0];
      if (back && back.id !== state.appliedLookSendBack) {
        state.appliedLookSendBack = back.id; // saved by the same write that takes the note, so it is taken once
        decision = { notes: back.note };
      }
    }
    const outcome = await runFilm(steps, state, decision);
    stopped(outcome, ctx);
    if (outcome.status !== "waiting" || outcome.gate !== "look") throw new KnownFailure("The film's test pictures are not ready.");

    // Each picture's name carries the fingerprint of what the owner will see, so new pictures never pass for old ones.
    const pictures = await Promise.all(outcome.files.map((f) => readFile(path.join(wiring.outDir, f))));
    const objects = await filmObjects(wiring.filmDir);
    const hash = createHash("sha256");
    for (const part of isOpen3d(film.brief.style) ? await openLookCode(wiring.filmDir) : await lookCode(wiring, isCartoonWorld(film.brief.style))) hash.update(part);
    for (const name of objects) hash.update(`\0obj_${name}.py\0`).update(await fileBytes(path.join(wiring.filmDir, `obj_${name}.py`)));
    const filmSha = pictures.reduce((h, p) => h.update(p), hash).digest("hex");
    if (pictures.length === 0) throw new KnownFailure("No test picture could be drawn. Press Run again.");
    const files: string[] = [];
    for (const [i, from] of outcome.files.entries()) {
      const name = `look-${filmSha.slice(0, 8)}-${i + 1}${path.extname(from)}`;
      await copyFile(path.join(wiring.outDir, from), path.join(ctx.attemptDir, name));
      files.push(name);
    }
    const captions = await lookCaptions(wiring.filmDir, outcome.files, state.voice?.durations ?? {});
    const check = state.review ? { checked: state.review.checked, open: state.review.open } : null;
    return { files, content: [{ kind: "look_frames", body: { files, filmSha, objects, back: state.appliedLookSendBack ?? null, captions, check } }], result: { pictures: files.length } };
  };
}

/** When each test picture is and what is being said then. A film folder that cannot say gives the times alone. */
async function lookCaptions(filmDir: string, files: string[], durations: Record<string, number>): Promise<string[]> {
  const json = (name: string) => readFile(path.join(filmDir, name), "utf8").then((t) => JSON.parse(t) as unknown, () => null);
  const starts = ((await json("events.json")) as { lines?: Record<string, number> } | null)?.lines ?? {};
  const lines = await json("lines.json");
  const text = new Map((Array.isArray(lines) ? (lines as Array<{ id?: string; text?: string }>) : []).map((l) => [l.id, l.text]));
  return files.map((f) => {
    const t = Number(/t_([\d.]+)\.jpg$/.exec(f)?.[1]);
    if (!Number.isFinite(t)) return "";
    const said = Object.entries(starts).find(([id, s]) => t >= s && t <= s + (durations[id] ?? 0))?.[0];
    return `${t} s${said && text.get(said) ? `: ${text.get(said)}` : ""}`.slice(0, 300);
  });
}

export function filmRenderAttempt(deps: FilmStageDeps): AttemptHandler {
  return async (ctx): Promise<StageOutput> => {
    const videoId = videoIdOf(ctx);
    const approved = await approvedScript(deps.db, videoId);
    if (!approved.ok) throw new KnownFailure(approved.reason);
    const film = await filmOf(deps, ctx);
    const { state } = film;
    const gated = hasLookGate(film.brief);
    // SAFETY: a film with test pictures is built and rendered only after the owner approved its newest test pictures.
    if (gated && (!(await approvedLook(deps.db, videoId)) || !(state.gate?.id === "look" || state.done.includes("look")))) throw new KnownFailure("The test pictures are not approved, or they changed after you approved them.");
    const waiting = state.gate?.id === (gated ? "look" : "treatment");
    if (!gated && !waiting && !state.done.includes("treatment")) throw new KnownFailure("The film's plan is not finished.");

    const { wiring, steps } = await onApprovedPlan(deps, ctx, film, approved.script);
    let decision: { approve: true } | { change: string } | undefined = waiting ? { approve: true } : undefined;
    if (state.done.includes("render")) {
      const back = (await deps.db.query<{ id: string; note: string }>("select id::text as id, note from approvals where video_id = $1 and gate = 'video' and decision = 'sent_back' order by seq desc limit 1", [videoId])).rows[0];
      if (back && back.id !== state.appliedVideoSendBack) {
        state.appliedVideoSendBack = back.id; // saved by the same write that takes the note, so it is taken once
        decision = { change: back.note };
      }
    }
    const outcome = await runFilm(steps, state, decision);
    stopped(outcome, ctx);
    if (outcome.status !== "done") throw new KnownFailure("The film is waiting for a step this app does not have.");

    const have = async (file: string) => (await lstat(file).catch(() => null))?.isFile() === true;
    if (!outcome.finalPath || !(await have(path.join(wiring.outDir, "final.mp4")))) {
      // Nothing to show: the render is marked undone, so Run again renders the saved film again (no new AI run).
      state.checks = null;
      state.finalPath = null;
      state.done = state.done.filter((x) => x !== "render");
      await steps.save(state);
      throw new KnownFailure(`The film could not be rendered: ${outcome.failures.join("; ") || "no file was made"}. Press Run again to render it once more.`.slice(0, 900));
    }
    const files: string[] = [];
    for (const [from, to] of OUTPUTS) {
      const source = path.join(wiring.outDir, from);
      if (!(await have(source))) continue;
      await copyFile(source, path.join(ctx.attemptDir, to));
      files.push(to);
    }
    const made = await objectFiles(wiring, ctx);
    return { files: [...files, ...made.files], result: { warnings: [...outcome.failures, ...(state.warnings ?? [])], objects: made.objects } };
  };
}
