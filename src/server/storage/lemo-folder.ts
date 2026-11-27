// The lemo films folder as this process sees it: one folder per video (the same folder the Mac helper runs Claude Code in), and the pinned library.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseLemoStyles, type LemoStyle } from "@/server/core/lemo";
import { safeJoin } from "./paths";

export const lemoDir = (videoId: string, env: NodeJS.ProcessEnv = process.env): Promise<string> => safeJoin(env.LEMO_FILMS_ROOT ?? "", videoId);

/** The styles of the installed lemo library (the helper's installer puts it inside the films folder). Empty when it is not there. */
export async function listLemoStyles(env: NodeJS.ProcessEnv = process.env): Promise<LemoStyle[]> {
  if (!env.LEMO_FILMS_ROOT) return [];
  const dir = path.join(env.LEMO_FILMS_ROOT, ".lemo-opuscar", "styles");
  const names = await readdir(dir).catch(() => [] as string[]);
  const jsons = await Promise.all(names.map((n) => readFile(path.join(dir, n, "style.json"), "utf8").then((t) => JSON.parse(t) as unknown).catch(() => null)));
  return parseLemoStyles(jsons);
}
