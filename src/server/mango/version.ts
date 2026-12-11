import { cp, lstat, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import type { FilmSeed } from "@/server/db/films";
import { safeWorkPath } from "@/server/engine/mcp/work-paths";
import { copyRegular } from "@/server/storage/regular-file";
import { ANYTHING_SYNC, syncFilm } from "./sync";
import { parseLabels, translationProblems } from "./translation-check";
import { warpAnchors } from "./warp";

// The file work of a language version: the same film in another language keeps the main film's drawing. Nothing here uses
// the AI. The main film's folder is only ever read.

/** What the language version has of its own, so the main film's copy of it is not brought over. */
const OWN = new Set(["lines.json", "FACTS.md", "TREATMENT.md", "TURNS.json", "STORY.json", "labels.json"]);
const MAX_FILE = 50 * 1024 * 1024;

async function readJson(file: string, what: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    throw new KnownFailure(`The main film's ${what} cannot be read, so it cannot be made again in another language.`);
  }
}

/** film/FACTS.md, film/TREATMENT.md and the sidecar (TURNS.json or STORY.json) of the main film, in this film's work folder. */
export async function writeSeedFiles(workDir: string, seed: FilmSeed): Promise<void> {
  const base = path.join(workDir, "film");
  await mkdir(base, { recursive: true });
  const files: Array<[string, string]> = [["FACTS.md", seed.facts], ["TREATMENT.md", seed.treatment], ...(seed.turns ? [[seed.turns.name, seed.turns.text] as [string, string]] : [])];
  for (const [name, text] of files) {
    const to = safeWorkPath(base, name);
    if (!to) throw new KnownFailure("The film folder cannot be written.");
    await rm(to, { recursive: true, force: true }); // a link or a folder in the way is removed, never written through
    await writeFile(to, text, { flag: "wx" });
  }
}

/** The models the main film used, copied before this film's own library snapshot is taken; one already there is kept. */
export async function copyKept(sourceDir: string, filmDir: string): Promise<void> {
  const from = path.join(sourceDir, "kept3d");
  const to = path.join(filmDir, "kept3d");
  if (!(await lstat(from).catch(() => null))?.isDirectory() || (await lstat(to).catch(() => null))) return;
  await mkdir(filmDir, { recursive: true });
  await cp(from, to, { recursive: true });
}

export interface RetimeInput {
  /** The main film's folder (read only). */
  sourceDir: string;
  workDir: string;
  filmDir: string;
  seed: FilmSeed;
  /** How long the main film's voice says each line, and the new voice. */
  sourceDurations: Record<string, number>;
  durations: Record<string, number>;
  /** An Anything in 3D film: the AI wrote its page, so the app's loader moves its time (page-warp.json), and its files are synced
   *  as that look's are (models included). */
  open?: boolean;
}

/**
 * The main film's drawing goes into this film's work folder (next to its own translated lines and labels), the time warp to
 * the new voice is written beside it, and both are saved in the film folder.
 */
export async function retimeFilm(a: RetimeInput): Promise<void> {
  const base = path.join(a.workDir, "film");
  // Everything is checked before anything is changed.
  const labels = parseLabels(await readFile(path.join(base, "labels.json"), "utf8").catch(() => ""));
  if (!labels) throw new KnownFailure("The translated labels (film/labels.json) are missing or not right.");
  const problems = translationProblems([], [], a.seed.texts, labels);
  if (problems.length) throw new KnownFailure(problems.join(" "));
  const events = (await readJson(path.join(a.sourceDir, "events.json"), "events.json")) as { dur?: number; lines?: Record<string, number> };
  if (typeof events.dur !== "number" || !events.lines) throw new KnownFailure("The main film has no events.json yet: it must be finished before it is made again in another language.");
  const listed = (await readJson(path.join(a.sourceDir, ".synced.json"), "drawing list")) as unknown;
  if (!Array.isArray(listed) || !listed.every((f) => typeof f === "string")) throw new KnownFailure("The main film's drawing list is not right.");
  const anchors = warpAnchors({ oldStarts: events.lines, oldLengths: a.sourceDurations, newLengths: a.durations, oldDur: events.dur });

  for (const rel of listed as string[]) {
    if (OWN.has(rel)) continue;
    const to = safeWorkPath(base, rel);
    if (!to) throw new KnownFailure("The main film's drawing has a file name that is not allowed.");
    await mkdir(path.dirname(to), { recursive: true });
    await rm(to, { recursive: true, force: true });
    await copyRegular(path.join(a.sourceDir, rel), to, MAX_FILE);
  }
  // What the app recorded about the drawing's downloads sits beside the film folder: without it the version loses the models' credits.
  for (const name of ["models-used.json", "box-hosts.json"]) {
    const from = path.join(path.dirname(a.sourceDir), name);
    if (!(await lstat(from).catch(() => null))) continue;
    const to = path.join(path.dirname(a.filmDir), name);
    await rm(to, { recursive: true, force: true });
    await copyRegular(from, to, MAX_FILE);
  }
  if (a.seed.turns) await writeFile(path.join(base, a.seed.turns.name), a.seed.turns.text);
  const warp = a.open ? "page-warp.json" : "warp.json";
  await rm(path.join(a.filmDir, warp), { force: true });
  await writeFile(path.join(a.filmDir, warp), JSON.stringify({ anchors }), { flag: "wx" });
  await syncFilm(a.workDir, a.filmDir, a.open ? ANYTHING_SYNC : undefined);
}
