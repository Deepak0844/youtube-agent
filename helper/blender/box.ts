import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rm } from "node:fs/promises";
import path from "node:path";
import { copyRegular, openRegular } from "../../src/server/storage/regular-file";

// SECURITY CONTROL: what goes into a Blender box and what comes out. In: plain files of the film, by name, with the kit's
// files and the model library on top. Out: only what is asked for by name, as a plain file within a size limit.

const MAX_INPUT = 20 * 1024 * 1024;
const FILM_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(py|json|txt)$/;
const VOICE_FILES = ["dur.json", "words.json"];
const CARD_FILE = /^([a-z0-9_-]{1,40}\.png|index\.json)$/;
const KIT_FILES = ["run.py", "kit.py", "cast.py", "world.py", "overlay.py", "borewell.py", "objects.py", "animal.py", "animal_rules.py", "piece_rules.py", "piece.py", "piece_water.py", "piece_computer.py", "piece_engine.py", "place_rules.py", "place_datacentre.py", "place_underwater.py", "place_space.py"];
const MODEL_FILE = /^[a-z0-9-]{1,60}\.glb$/;
const OBJECT_FILE = /^obj_.*\.py$/i;
const MAX_OBJECT_FILES = 2;
const MAX_KEPT_LIST = 256 * 1024;
/** The film's own files that never change a picture, or that the app makes from the film. */
const NOT_STAGED = new Set(["mix.py", "events.json", "texts3d.json", ".synced.json"]);
const NOT_IN_KEY = new Set(["cues.json", "lines.json", "FRAMES.json"]);
export const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Every file under `dir` is a plain file or a folder. A link anywhere refuses the job. */
async function noLinks(dir: string, left = { files: 20_000 }): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isSymbolicLink() || --left.files < 0) throw new Error("The film folder holds a link or too many files.");
    if (e.isDirectory()) await noLinks(path.join(dir, e.name), left);
  }
}

async function copyInto(from: string, to: string): Promise<void> {
  await mkdir(path.dirname(to), { recursive: true });
  await rm(to, { recursive: true, force: true });
  await copyRegular(from, to, MAX_INPUT);
}

const isDir = async (d: string) => (await lstat(d).catch(() => null))?.isDirectory() === true;

export async function stageBox(box: string, filmDir: string, kitDir: string, worldDir: string): Promise<void> {
  await noLinks(filmDir);
  for (const d of [".home", ".tmp", "out"]) await mkdir(path.join(box, d), { recursive: true });
  const entries = await readdir(filmDir, { withFileTypes: true });
  if (entries.filter((e) => OBJECT_FILE.test(e.name)).length > MAX_OBJECT_FILES) throw new Error(`A film may build at most ${MAX_OBJECT_FILES} new objects: it has more obj_*.py object files than that.`);
  for (const e of entries) {
    if (e.isFile() && FILM_FILE.test(e.name) && !NOT_STAGED.has(e.name)) await copyInto(path.join(filmDir, e.name), path.join(box, e.name));
  }
  for (const f of VOICE_FILES) {
    const from = path.join(filmDir, "voice", f);
    if ((await lstat(from).catch(() => null))?.isFile()) await copyInto(from, path.join(box, "voice", f));
  }
  const cards = path.join(filmDir, "captions3d");
  if (await isDir(cards)) for (const f of await readdir(cards)) if (CARD_FILE.test(f)) await copyInto(path.join(cards, f), path.join(box, "captions3d", f));
  // Last: a film file of the same name never replaces the kit's.
  for (const f of KIT_FILES) await copyInto(path.join(kitDir, f), path.join(box, f));
  // The whole library, not a list the film gives. Nothing of the film is ever put in world/.
  await copyInto(path.join(worldDir, "catalog.json"), path.join(box, "world", "catalog.json"));
  for (const f of await readdir(path.join(worldDir, "models"))) if (MODEL_FILE.test(f)) await copyInto(path.join(worldDir, "models", f), path.join(box, "world", "models", f));
  await stageKept(box, path.join(filmDir, "kept3d"));
}

/**
 * The owner's kept objects, as the copy the app made for this film. Nothing is added when there are none: even an empty
 * file would change pictureKey, and a film made before would draw its finished frames again.
 */
async function stageKept(box: string, kept: string): Promise<void> {
  const list = path.join(kept, "catalog.json");
  if (!(await lstat(list).catch(() => null))?.isFile()) return;
  const fh = await openRegular(list);
  let names: string[] = [];
  try {
    if ((await fh.stat()).size <= MAX_KEPT_LIST) names = Object.keys(JSON.parse(await fh.readFile("utf8")) as object);
  } finally {
    await fh.close();
  }
  if (!names.length) return;
  const to = path.join(box, "world", "mine");
  await copyInto(list, path.join(to, "catalog.json"));
  for (const f of await readdir(kept)) if (MODEL_FILE.test(f)) await copyInto(path.join(kept, f), path.join(to, f));
}

/** Names the version of everything that decides how a frame looks. Frames drawn under another key are not reused. */
export async function pictureKey(box: string): Promise<string> {
  const files: string[] = [];
  const walk = async (rel: string): Promise<void> => {
    for (const e of await readdir(path.join(box, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (!rel && (e.name === "out" || e.name === ".home" || e.name === ".tmp" || NOT_IN_KEY.has(e.name))) continue;
      if (e.isDirectory()) await walk(r);
      else if (e.isFile()) files.push(r);
    }
  };
  await walk("");
  const hash = createHash("sha256");
  for (const f of files.sort()) {
    const body = await readFile(path.join(box, f));
    hash.update(`${f}\0${body.length}\0`).update(body);
  }
  return hash.digest("hex").slice(0, 16);
}

/**
 * True when `file` is really where it says it is inside the box, with no link anywhere on the way. A film may make links
 * in its box; this helper runs outside the sandbox and would follow them. Ask only after Blender's processes are gone.
 */
export async function reallyInBox(box: string, file: string): Promise<boolean> {
  try {
    return (await realpath(file)) === path.join(await realpath(box), path.relative(box, file));
  } catch {
    return false;
  }
}

/** Copies one picture out of the box. False when it is missing, a link, too big or not a PNG. */
export async function takePng(box: string, from: string, to: string, maxBytes: number): Promise<boolean> {
  try {
    if (!(await reallyInBox(box, from))) return false;
    const fh = await openRegular(from);
    try {
      const head = Buffer.alloc(PNG.length);
      await fh.read(head, 0, PNG.length, 0);
      if (!head.equals(PNG)) return false;
    } finally {
      await fh.close();
    }
    await rm(to, { recursive: true, force: true });
    await copyRegular(from, to, maxBytes);
    return true;
  } catch {
    return false;
  }
}

/** One file out of the box as bytes. Null when it is missing, a link, not a plain file or over the size. */
export async function readFromBox(box: string, file: string, maxBytes: number): Promise<Buffer | null> {
  try {
    if (!(await reallyInBox(box, file))) return null;
    const fh = await openRegular(file);
    try {
      if ((await fh.stat()).size > maxBytes) return null;
      const bytes = await fh.readFile();
      return bytes.length <= maxBytes ? bytes : null;
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

/** The size of everything in the box, links not followed. */
export async function sizeOf(dir: string): Promise<number> {
  let total = 0;
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? await sizeOf(p) : ((await lstat(p).catch(() => null))?.size ?? 0);
  }
  return total;
}
