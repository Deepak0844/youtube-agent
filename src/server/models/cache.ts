// The app's own store of downloaded 3D models, so a model is downloaded once and reused by later films without a key.
// <storage root>/models/<source>/<source id>/model.glb and meta.json (its licence and author, for the credits).
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { safeJoin } from "@/server/storage/paths";
import { matches, type ModelCandidate } from "./sources";

export type KeptModel = Omit<ModelCandidate, "preview"> & { triangles: number; bytes: number; keptAt: string };

const ID = /^(sketchfab|nasa|polyhaven):([\w-]{1,80})$/;
function parts(id: string): [string, string] {
  const m = ID.exec(id);
  if (!m) throw new Error(`Not a model id: ${id.slice(0, 80)}`);
  return [m[1]!, m[2]!];
}

/** Write by temp file and rename, so a reader or a second writer never sees half a file. */
async function writeWhole(dir: string, name: string, fill: (tmp: string) => Promise<void>): Promise<string> {
  const tmp = path.join(dir, `.${name}.${randomUUID()}.tmp`);
  try {
    await fill(tmp);
    await rename(tmp, path.join(dir, name));
  } finally {
    await rm(tmp, { force: true });
  }
  return path.join(dir, name);
}

export function modelCache(root: string) {
  const top = path.join(root, "models");
  return {
    async get(id: string): Promise<{ file: string; meta: KeptModel } | null> {
      const [source, sid] = parts(id);
      const dir = await safeJoin(root, "models", source, sid);
      try {
        const meta = JSON.parse(await readFile(path.join(dir, "meta.json"), "utf8")) as KeptModel;
        const file = path.join(dir, "model.glb");
        await stat(file);
        return { file, meta };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },

    async put(id: string, glbFile: string, meta: KeptModel): Promise<string> {
      const [source, sid] = parts(id);
      await mkdir(path.join(top, source, sid), { recursive: true });
      const dir = await safeJoin(root, "models", source, sid);
      const file = await writeWhole(dir, "model.glb", (tmp) => copyFile(glbFile, tmp));
      await writeWhole(dir, "meta.json", (tmp) => writeFile(tmp, JSON.stringify(meta, null, 1)));
      return file;
    },

    /** Kept models whose name has every word of `what`; offered as source "kept", id "kept:<source>:<id>". */
    async search(what: string): Promise<ModelCandidate[]> {
      const out: ModelCandidate[] = [];
      const list = async (dir: string) => readdir(dir).catch(() => [] as string[]);
      for (const source of await list(top)) {
        for (const sid of await list(path.join(top, source))) {
          const id = `${source}:${sid}`;
          if (!ID.test(id)) continue;
          const kept = await this.get(id).catch(() => null);
          if (kept && matches(what, kept.meta.name)) out.push({ ...kept.meta, id: `kept:${id}`, source: "kept", preview: null });
        }
      }
      return out;
    },
  };
}
