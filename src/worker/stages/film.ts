import { copyFile, lstat, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type pg from "pg";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { loadFilm, type FilmRow } from "@/server/db/films";
import { approvedScript } from "@/server/db/stage-content";
import { EngineLimitError } from "@/server/engine/limit";
import { safeWorkPath } from "@/server/engine/mcp/work-paths";
import type { ChildRegistry } from "@/server/render/child";
import { filmScript } from "@/server/mango/content";
import { filmDeps, type FilmWiring, type FilmWiringArgs } from "@/server/mango/deps";
import { runFilm, type FilmDeps, type FilmOutcome } from "@/server/mango/steps";
import { parseLines, type FilmLine } from "@/server/mango/voice";
import { videoIdOf, type AttemptHandler, type StageOutput } from "./attempt";
import type { StageDeps } from "./deps";

// The two stages of a Mango film made from the app. `draft` is the research and the plan; it ends where the owner has to
// approve. `render` runs only on the plan the owner approved: voice, drawing, sound, render and the one fix round. Both
// run the same film steps (server/mango/steps.ts), whose saved state says what is left, so a repeated job asks for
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
    const script = filmScript(film.brief.topic, lines, await read("film/TREATMENT.md"), await read("film/FACTS.md"), state.appliedSendBack ?? null);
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

export function filmRenderAttempt(deps: FilmStageDeps): AttemptHandler {
  return async (ctx): Promise<StageOutput> => {
    const videoId = videoIdOf(ctx);
    const approved = await approvedScript(deps.db, videoId);
    if (!approved.ok) throw new KnownFailure(approved.reason);
    const film = await filmOf(deps, ctx);
    const { state } = film;
    const waiting = state.gate?.id === "treatment";
    if (!waiting && !state.done.includes("treatment")) throw new KnownFailure("The film's plan is not finished.");
    const { lines: approvedList, treatment, facts } = approved.script;
    const lines = parseLines(JSON.stringify(approvedList ?? null));
    if (typeof treatment !== "string" || typeof facts !== "string") throw new KnownFailure("The approved plan is incomplete. Send it back for a new one.");

    const { wiring, steps } = await wire(deps, ctx, film, lines);
    await putApproved(wiring, [["lines.json", JSON.stringify(lines, null, 1)], ["TREATMENT.md", treatment], ["FACTS.md", facts]]);
    const outcome = await runFilm(steps, state, waiting ? { approve: true } : undefined);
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
    return { files, result: { warnings: outcome.failures } };
  };
}
