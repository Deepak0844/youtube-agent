import { randomBytes } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { MAX_MODEL_BYTES, modelProblem, OBJECT_NAME, objectInfoSchema } from "@/server/mango/model-file";
import ours from "../../../engine-kit/cartoon-world/catalog.json";
import { safeJoin, videoPath } from "./paths";
import { copyRegular, openRegular } from "./regular-file";

// SECURITY CONTROL: the owner's kept objects, <root>/assets/library3d/. Only the web app writes here, and only a model
// file that passes the check again; the worker only reads. A new film takes its own copy (kept3d/ in its film folder), so
// keeping or removing never changes a film that has started.

const MAX_PICTURE = 2 * 1024 * 1024;
const MAX_TOTAL = 25 * 1024 * 1024;
const MAX_TEXT = 256 * 1024;
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);

const keptSchema = z.object({ name: z.string().regex(OBJECT_NAME), info: objectInfoSchema, videoId: z.uuid(), at: z.string().max(40) }).strict();
export type Kept = z.infer<typeof keptSchema>;

const libraryDir = (root: string) => path.join(path.resolve(root), "assets", "library3d");
const isFile = async (f: string) => (await lstat(f).catch(() => null))?.isFile() === true;

async function readBytes(file: string, max: number): Promise<Buffer> {
  const fh = await openRegular(file);
  try {
    if ((await fh.stat()).size > max) throw new Error("too big");
    return await fh.readFile();
  } finally {
    await fh.close();
  }
}

/** The list as it is. Throws when it is there and cannot be read, so that nothing is written over it. */
async function readList(root: string): Promise<Kept[]> {
  let text: string;
  try {
    text = await readFile(path.join(libraryDir(root), "catalog.json"), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  if (text.length > MAX_TEXT) throw new Error("the list of kept objects is too big");
  return z.array(keptSchema).parse(JSON.parse(text));
}

export const listKept = (root: string): Promise<Kept[]> => readList(root).catch(() => []);

/** Puts a file in place whole: written beside it, then renamed over it. */
async function put(file: string, body: Buffer | string): Promise<void> {
  const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(tmp, body, { flag: "wx" });
  await rename(tmp, file);
}
const writeList = (root: string, list: Kept[]) => put(path.join(libraryDir(root), "catalog.json"), JSON.stringify(list, null, 1));

// One writer at a time, so two presses cannot lose one. The web app is one process; kept on globalThis because Next may
// load this file more than once in it.
const queue = globalThis as unknown as { __modelLibrary?: Promise<unknown> };
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const turn = (queue.__modelLibrary ?? Promise.resolve()).then(work);
  queue.__modelLibrary = turn.catch(() => undefined);
  return turn;
}

type Answer = { ok: true } | { ok: false; error: string };
const no = (error: string): Answer => ({ ok: false, error });

/**
 * `made` is the names the video's latest render gave: older object files stay on disk and must not be kept.
 * `unchanged` says, after the files are read, that no newer render has started to replace them.
 */
export function keepObject(root: string, videoId: string, name: string, made: readonly string[], unchanged: () => Promise<boolean> = async () => true): Promise<Answer> {
  return inTurn(async () => {
    if (!OBJECT_NAME.test(name)) return no("That is not an object's name.");
    if (Object.hasOwn(ours.objects, name) || Object.hasOwn(ours.people, name)) return no(`"${name}" is the name of one of our own objects.`);
    if (!made.includes(name)) return no("The latest render of this video did not make that object.");
    let list: Kept[];
    try {
      list = await readList(root);
    } catch {
      return no("The list of kept objects cannot be read, so nothing was changed.");
    }
    if (list.some((k) => k.name === name)) return no(`The name "${name}" is already taken by a kept object.`);

    let model: Buffer, picture: Buffer, info: Kept["info"];
    try {
      videoPath(path.resolve(root), videoId); // throws on anything that is not a video's id
      const from = (ext: string) => safeJoin(path.resolve(root), "videos", videoId, `object-${name}.${ext}`);
      model = await readBytes(await from("glb"), MAX_MODEL_BYTES);
      picture = await readBytes(await from("jpg"), MAX_PICTURE);
      info = objectInfoSchema.parse(JSON.parse((await readBytes(await from("json"), MAX_TEXT)).toString("utf8")));
    } catch {
      return no("This object's files are missing or not usable.");
    }
    if (!(await unchanged())) return no("The film is being made again. Wait for it to finish.");
    const wrong = modelProblem(model);
    if (wrong) return no(wrong);
    if (!picture.subarray(0, JPEG.length).equals(JPEG)) return no("This object's picture is not usable.");

    const dir = libraryDir(root);
    let total = model.length + picture.length;
    for (const k of list) for (const ext of ["glb", "jpg"]) total += (await lstat(path.join(dir, `${k.name}.${ext}`)).catch(() => null))?.size ?? 0;
    if (total > MAX_TOTAL) return no("Kept objects may take 25 MB in total. Remove one in Settings, Assets first.");

    await mkdir(dir, { recursive: true });
    // Files first and the list last: a name that is listed always has its files.
    await put(path.join(dir, `${name}.glb`), model);
    await put(path.join(dir, `${name}.jpg`), picture);
    await writeList(root, [...list, { name, info, videoId, at: new Date().toISOString() }]);
    return { ok: true };
  });
}

export function removeKept(root: string, name: string): Promise<boolean> {
  return inTurn(async () => {
    const list = await readList(root);
    if (!list.some((k) => k.name === name)) return false; // a listed name has passed OBJECT_NAME
    // The list first and the files after: the other way round, a film could copy a listed name with no file.
    await writeList(root, list.filter((k) => k.name !== name));
    for (const ext of ["glb", "jpg"]) await rm(path.join(libraryDir(root), `${name}.${ext}`), { force: true });
    return true;
  });
}

/**
 * Fixes what a film can see of the library, once: <filmDir>/kept3d, its catalog.json in the shape the Blender box reads.
 * Written even when empty, so that something kept later does not appear in a film half way.
 */
export async function snapshotKept(root: string, filmDir: string): Promise<void> {
  const to = path.join(filmDir, "kept3d");
  if (await lstat(to).catch(() => null)) return;
  await mkdir(filmDir, { recursive: true });
  const tmp = `${to}.${randomBytes(6).toString("hex")}.tmp`;
  await mkdir(tmp);
  try {
    const box: Record<string, unknown> = {};
    for (const { name, info } of await listKept(root)) {
      const from = (ext: string) => path.join(libraryDir(root), `${name}.${ext}`);
      if (!(await isFile(from("glb"))) || !(await isFile(from("jpg")))) continue;
      try {
        await copyRegular(from("glb"), path.join(tmp, `${name}.glb`), MAX_MODEL_BYTES);
        await copyRegular(from("jpg"), path.join(tmp, `${name}.jpg`), MAX_PICTURE);
      } catch {
        continue; // removed while it was being copied
      }
      box[name] = { group: "mine", file: `../mine/${name}.glb`, size: info.size, colours: info.colours, wheels: info.wheels, opens: info.swing !== null, reaches: false, swing: info.swing };
    }
    await writeFile(path.join(tmp, "catalog.json"), JSON.stringify(box));
    await rename(tmp, to).catch((e: unknown) => {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== "ENOTEMPTY" && code !== "EEXIST") throw e; // another took the copy first: that one stands
    });
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
