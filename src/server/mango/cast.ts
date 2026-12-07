import { lstat, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import { copyRegular } from "@/server/storage/regular-file";

// A series' cast: the characters, places and props Part 1 draws in film/cast/, saved with the series and given back to every
// later part unchanged. The files were written by the AI, so only plain files with the film folder's names and types are copied.

export const castDir = (root: string, seriesId: string): string => path.join(root, "series", seriesId, "cast");

const TYPES = new Set([".js", ".json", ".css", ".md", ".txt", ".woff2", ".jpg", ".png"]);
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const LIMITS = { files: 100, bytes: 20 * 1024 * 1024, depth: 3 };

/** The files under dir, sorted; empty when there is no such folder. A link, an odd name or too much of anything is refused. */
async function list(dir: string): Promise<string[]> {
  const out: string[] = [];
  let bytes = 0;
  const walk = async (rel: string, depth: number): Promise<void> => {
    for (const e of await readdir(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (!SEGMENT.test(e.name) || !(e.isFile() || e.isDirectory()) || (e.isFile() && !TYPES.has(path.extname(e.name).toLowerCase())) || (e.isDirectory() && depth >= LIMITS.depth))
        throw new KnownFailure(`cast/${r} is not allowed in the cast folder`);
      if (e.isDirectory()) await walk(r, depth + 1);
      else {
        out.push(r);
        bytes += (await lstat(path.join(dir, r))).size;
        if (out.length > LIMITS.files || bytes > LIMITS.bytes) throw new KnownFailure("the cast folder is too big");
      }
    }
  };
  if ((await lstat(dir).catch(() => null))?.isDirectory()) await walk("", 1);
  return out.sort();
}

const IMPORT = /(?:^|[;}])\s*(?:import|export)\b[^'";()=]*?(?:\bfrom\s*)?["']([^"'\n]+)["']|\bimport\s*\(\s*["']([^"'\n]+)["']/gm;

/** Why <filmDir>/cast cannot be saved as a series' cast; empty = it can. Reads files only: nothing is run. */
export async function castProblems(filmDir: string): Promise<string[]> {
  const dir = path.join(filmDir, "cast");
  let files: string[];
  try {
    files = await list(dir);
  } catch (e) {
    return [e instanceof Error ? e.message : "the cast folder cannot be read"];
  }
  const out: string[] = [];
  if (!files.includes("CAST.md")) out.push("film/cast/CAST.md is missing.");
  const code = files.filter((f) => f.endsWith(".js"));
  if (!code.length) out.push("film/cast/ has no drawing code (.js).");
  for (const f of code) {
    const text = await readFile(path.join(dir, f), "utf8");
    // Real import and export statements only: "from" also turns up in comments and in strings like get('from').
    const bare = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const m of bare.matchAll(IMPORT)) {
      const from = (m[1] ?? m[2])!;
      const inside = from.startsWith(".") && !path.posix.join(path.posix.dirname(f), from).startsWith("..");
      if (!inside && !/^(?:\/core\/|\/node_modules\/three\/|three(?:\/|$))/.test(from)) out.push(`film/cast/${f} imports ${from}, which is outside film/cast/.`);
    }
  }
  return out;
}

/** Makes `to` an exact copy of `from`. */
export async function copyCast(from: string, to: string): Promise<void> {
  const files = await list(from);
  const tmp = `${to}.tmp`;
  await rm(tmp, { recursive: true, force: true });
  await mkdir(tmp, { recursive: true });
  for (const f of files) {
    await mkdir(path.dirname(path.join(tmp, f)), { recursive: true });
    await copyRegular(path.join(from, f), path.join(tmp, f), LIMITS.bytes);
  }
  await rm(to, { recursive: true, force: true }); // a link in the way is removed, never written through
  await rename(tmp, to);
}

async function same(a: string, b: string): Promise<boolean> {
  try {
    const [x, y] = [await list(a), await list(b)];
    if (x.join("\n") !== y.join("\n")) return false;
    for (const f of x) if (!(await readFile(path.join(a, f))).equals(await readFile(path.join(b, f)))) return false;
    return true;
  } catch {
    return false; // something that may not be there at all
  }
}

/** Puts the saved cast into <workFilmDir>/cast. True when what was there differed from it. */
export async function restoreCast(savedDir: string, workFilmDir: string): Promise<boolean> {
  if (!(await list(savedDir)).length) throw new KnownFailure("The series' saved cast is missing, so this part cannot be drawn.");
  const to = path.join(workFilmDir, "cast");
  if (await same(savedDir, to)) return false;
  await mkdir(workFilmDir, { recursive: true });
  await copyCast(savedDir, to);
  return true;
}

/** Added to every drawing task of a series part. */
export const castTask = (role: "first" | "next"): string =>
  role === "first"
    ? "\n\nThis film is Part 1 of a series: later parts reuse its cast. Put every recurring character, place and prop, with every file they need to draw (copy style engine files there too), in film/cast/. Nothing in film/cast/ imports from outside it except /core/ and three. Write film/cast/CAST.md: names, looks, poses and expressions."
    : "\n\nfilm/cast/ holds the series' saved cast. Read film/cast/CAST.md first, use that cast, and never change anything in film/cast/: put new things outside it.";
