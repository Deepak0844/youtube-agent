import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import { modelCache } from "@/server/models/cache";
import type { SubjectModel } from "@/server/models/subject";
import { rememberModel } from "./credits";

// The owner's picked subject, put into the film by the app before each drawing run: the drawing AI never fetches it, and it
// cannot be left out. The model comes from the app's own store, where the subject stage kept it.

const SIDES = ["front", "side", "back"] as const;

/** The model's path in the film, as the prompt names it. */
export const subjectFile = (m: Pick<SubjectModel, "id">): string => `film/assets/models/${m.id.replace(":", "-")}.glb`;

/**
 * Copies the kept GLB into `<workDir>/film/assets/models/` (temp file and rename), writes `film/subject.json` for the kit's
 * loadSubject, puts the three pieces pictures in `refDir` (seeded as ref/subject/) and credits the model.
 */
export async function placeSubject(o: { root: string; videoId: string; workDir: string; filmDir: string; refDir: string; model: SubjectModel }): Promise<void> {
  const m = o.model;
  // The film's own copy (its piece numbers belong to it); a pick prepared before films kept one uses the shared store.
  const own = path.join(o.root, "videos", o.videoId, "subject", "model.glb");
  const kept = (await stat(own).then((x) => x.isFile(), () => false)) ? { file: own } : await modelCache(o.root).get(m.id).catch(() => null);
  if (!kept) throw new KnownFailure("The picked subject model is no longer kept by the app. Pick it again on the script step.");
  const film = path.join(o.workDir, "film");
  const rel = subjectFile(m).slice("film/".length);
  const dest = path.join(film, rel);
  await mkdir(path.dirname(dest), { recursive: true });
  for (const f of await readdir(path.dirname(dest)).catch(() => [] as string[])) if (f.endsWith(".tmp")) await rm(path.join(path.dirname(dest), f), { force: true });
  const tmp = `${dest}.${process.pid}.tmp`;
  await copyFile(kept.file, tmp);
  await rename(tmp, dest);
  await rm(path.join(film, "subject.json"), { force: true }); // a link in the way is removed, never written through
  await writeFile(path.join(film, "subject.json"), JSON.stringify({ file: rel, pieces: m.pieces.map((p) => ({ n: p.n, node: p.node, triangles: p.triangles, size: p.size, center: p.center })) }), { flag: "wx" });
  await rm(o.refDir, { recursive: true, force: true });
  await mkdir(o.refDir, { recursive: true });
  for (const [i, side] of SIDES.entries()) {
    const pic = m.pictures[i];
    if (pic) await copyFile(path.join(o.root, pic), path.join(o.refDir, `${side}.jpg`)).catch(() => undefined);
  }
  await rememberModel(o.filmDir, { id: m.id, file: rel, name: m.name, author: m.author, licence: m.licence, url: m.url });
}

