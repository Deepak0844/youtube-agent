import { lstat, mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import { OBJECT_NAME } from "@/server/mango/model-file";
import { copyRegular } from "@/server/storage/regular-file";

// SECURITY CONTROL: the only way a file the AI wrote reaches the folder the renderers read. Everything under work/film is
// checked first (plain files, allowed names and types, count and size); only then is anything copied. What the app itself
// makes in the film folder is never taken from the AI and never removed.

const TYPES = new Set([".html", ".js", ".json", ".css", ".py", ".md", ".txt", ".woff2", ".jpg", ".png", ".wav"]);
const NAMED = new Set(["CREDITS"]);
const APP_MADE = new Set(["voice", "fonts", "stills", "out", "video.mp4", "events.json", "captions3d", "frames3d", "texts3d.json", "words3d.json", "warp.json", "page-warp.json", "objects3d", "kept3d", "world3d"]);
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const MAX_DEPTH = 4;
const LIMITS = { maxFiles: 300, maxBytes: 200 * 1024 * 1024 };

/** What a free-form 3D film may bring in from the internet, beside the usual types. */
export const ASSET_TYPES: readonly string[] = [".glb", ".gltf", ".bin", ".hdr", ".ktx2", ".wasm", ".jpg", ".png", ".woff2"];
export const MAX_ASSET_BYTES = 50 * 1024 * 1024;
export const MAX_ASSETS_BYTES = 150 * 1024 * 1024;

export interface SyncOptions {
  maxFiles?: number;
  maxBytes?: number;
  maxFileBytes?: number;
  /** Allowed beside the usual types. */
  types?: readonly string[];
  /** Made by the app beside the usual ones (top level of film/). */
  appMade?: readonly string[];
}
export const ANYTHING_SYNC: SyncOptions = { types: ASSET_TYPES, maxFileBytes: MAX_ASSET_BYTES, appMade: ["app", "words.json", "cues.json"] };
type Max = typeof LIMITS & SyncOptions;
/** The files of the last sync, kept in the film folder so a later one can remove what the AI took away. */
const LIST = ".synced.json";

const refuse = (why: string) => new KnownFailure(`The film folder was not copied: ${why}.`);

async function listed(root: string, rel: string, depth: number, out: Array<{ rel: string; bytes: number }>, max: Max): Promise<void> {
  for (const e of await readdir(path.join(root, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isSymbolicLink()) throw refuse(`${r} is a link`);
    if (!SEGMENT.test(e.name)) throw refuse(`${r} has a name that is not allowed (letters, digits, . _ - only)`);
    // Whatever the capitals: on a Mac disk "Kept3d" and "kept3d" are one folder.
    if (!rel && (APP_MADE.has(e.name.toLowerCase()) || max.appMade?.includes(e.name.toLowerCase()))) throw refuse(`${r} is made by the app; leave it out of film/`);
    // On a Mac disk OBJ_crane.py is found as obj_crane.py: only the exact spelling is checked and approved.
    if (!rel && /^obj_.*\.py$/i.test(e.name) && !(e.name.startsWith("obj_") && e.name.endsWith(".py") && OBJECT_NAME.test(e.name.slice(4, -3)))) throw refuse(`${r} is not a good object file name (obj_<name>.py: small letters, numbers and hyphens)`);
    if (e.isDirectory()) {
      if (depth >= MAX_DEPTH) throw refuse(`${r} is too deep`);
      await listed(root, r, depth + 1, out, max);
      continue;
    }
    if (!e.isFile()) throw refuse(`${r} is not a plain file`);
    const type = path.extname(e.name).toLowerCase();
    if (!NAMED.has(e.name) && !TYPES.has(type) && !max.types?.includes(type)) throw refuse(`${r} has a file type that is not allowed`);
    const size = (await lstat(path.join(root, r))).size;
    if (max.maxFileBytes !== undefined && size > max.maxFileBytes) throw refuse(`${r} is too big (over ${Math.round(max.maxFileBytes / 1024 / 1024)} MB)`);
    out.push({ rel: r, bytes: size });
    if (out.length > max.maxFiles) throw refuse(`more than ${max.maxFiles} files`);
  }
}

export async function syncFilm(workDir: string, filmDir: string, options: SyncOptions = {}): Promise<{ files: number; bytes: number }> {
  const max: Max = { ...LIMITS, ...options };
  const from = path.join(workDir, "film");
  if (!(await lstat(from).catch(() => null))?.isDirectory()) throw refuse("there is no film folder (write the film under film/)");
  const files: Array<{ rel: string; bytes: number }> = [];
  await listed(from, "", 1, files, max);
  const bytes = files.reduce((n, f) => n + f.bytes, 0);
  if (bytes > max.maxBytes) throw refuse(`it is too big (over ${Math.round(max.maxBytes / 1024 / 1024)} MB)`);

  const before = await readFile(path.join(filmDir, LIST), "utf8").then((t) => JSON.parse(t) as string[], () => []);
  const now = new Set(files.map((f) => f.rel));
  for (const rel of before) {
    if (now.has(rel) || !rel.split("/").every((s) => SEGMENT.test(s))) continue;
    await rm(path.join(filmDir, rel), { force: true });
    for (let d = path.dirname(rel); d !== "."; d = path.dirname(d)) await rmdir(path.join(filmDir, d)).catch(() => undefined); // only empty ones go
  }
  for (const f of files) {
    const to = path.join(filmDir, f.rel);
    let parent = filmDir;
    for (const s of f.rel.split("/").slice(0, -1)) {
      parent = path.join(parent, s);
      const st = await lstat(parent).catch(() => null);
      if (st && !st.isDirectory()) await rm(parent, { force: true });
      await mkdir(parent, { recursive: true });
    }
    // Copy beside the target, then rename over it: a link or a folder in the way is replaced, never written through.
    const tmp = `${to}.tmp`;
    await rm(tmp, { recursive: true, force: true });
    await copyRegular(path.join(from, f.rel), tmp, max.maxBytes);
    if ((await lstat(to).catch(() => null))?.isDirectory()) await rm(to, { recursive: true, force: true });
    await rename(tmp, to);
  }
  await writeFile(path.join(filmDir, LIST), JSON.stringify([...now]));
  return { files: files.length, bytes };
}
