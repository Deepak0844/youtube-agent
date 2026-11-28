// The lemo films folder as this process sees it: one folder per video (the same folder the Mac helper runs Claude Code in), and the pinned library.
import { constants } from "node:fs";
import { lstat, open, readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { parseLemoStyles, type LemoStyle } from "@/server/core/lemo";
import { safeJoin } from "./paths";

export const lemoDir = (videoId: string, env: NodeJS.ProcessEnv = process.env): Promise<string> => safeJoin(env.LEMO_FILMS_ROOT ?? "", videoId);

/**
 * One small file from a film's folder, or null. The folder is written by an agent: only a regular file whose real path is exactly the
 * asked one (no link anywhere) and that is not over the limit is read. `rel` must be a name the app chose, never one from the folder.
 */
export async function readFilmFile(videoId: string, rel: string, maxBytes: number): Promise<Buffer | null> {
  try {
    const root = await realpath(await lemoDir(videoId));
    const file = path.join(root, ...rel.split("/"));
    if ((await realpath(file)) !== file || !(await lstat(file)).isFile()) return null;
    const fh = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const size = (await fh.stat()).size;
      if (size > maxBytes) return null;
      const out = Buffer.alloc(size);
      const { bytesRead } = await fh.read(out, 0, size, 0);
      return out.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

/** The styles of the installed lemo library (the helper's installer puts it inside the films folder). Empty when it is not there. */
export async function listLemoStyles(env: NodeJS.ProcessEnv = process.env): Promise<LemoStyle[]> {
  if (!env.LEMO_FILMS_ROOT) return [];
  const dir = path.join(env.LEMO_FILMS_ROOT, ".lemo-opuscar", "styles");
  const names = await readdir(dir).catch(() => [] as string[]);
  const jsons = await Promise.all(names.map((n) => readFile(path.join(dir, n, "style.json"), "utf8").then((t) => JSON.parse(t) as unknown).catch(() => null)));
  return parseLemoStyles(jsons);
}
