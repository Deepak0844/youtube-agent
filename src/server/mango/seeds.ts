import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { is3d, isCartoonWorld, isOpen3d, type FilmStyle } from "@/server/core/film-form";
import type { WorkspaceSeeds } from "@/server/engine/workspace";
import { kitDirs } from "./anything-renderer";
import type { AiRequest } from "./steps";

// The read-only files a film's AI run gets, laid out in a scratch folder. The treatment gets no demo: it is not there
// at all.

const KIT = path.resolve("engine-kit/mango");
const KIT_3D = path.resolve("engine-kit/blender");
const WORLD = path.resolve("engine-kit/cartoon-world");
const KIT_WEB = path.resolve("engine-kit/mango-world");
const KIT_OPEN = path.resolve("engine-kit/anything-3d");

export async function seedsFor(seed: AiRequest["seed"], scratch: string, style: FilmStyle, filmDir?: string, kitVersion: 1 | 2 = 1): Promise<WorkspaceSeeds> {
  const three = is3d(style);
  const web = isCartoonWorld(style);
  if (isOpen3d(style)) {
    const styleDir = path.join(scratch, "style");
    await mkdir(styleDir, { recursive: true });
    const open = kitDirs(kitVersion);
    await cp(open.guide, path.join(styleDir, "STYLE.md"));
    if (seed !== "film") {
      const guides = path.join(scratch, "guides");
      await cp(path.join(KIT, "guides", "DIRECTOR.md"), path.join(guides, "DIRECTOR.md"));
      return { refDirs: [{ from: guides, to: "guides" }, { from: styleDir, to: "style" }] };
    }
    await cp(path.join(KIT_OPEN, "starter"), path.join(styleDir, "demo"), { recursive: true });
    if (kitVersion === 1) await cp(path.join(open.kit, "demo-index.html"), path.join(styleDir, "demo", "index.html"));
    const kitDir = path.join(scratch, "kit");
    await mkdir(kitDir, { recursive: true });
    for (const f of ["real.js", "sets.js", ...(kitVersion === 2 ? ["parts.js", "action.js", "labels.js"] : [])]) await cp(path.join(open.kit, f), path.join(kitDir, f));
    const worldDir = path.join(scratch, "world");
    await mkdir(worldDir, { recursive: true });
    await cp(path.join(WORLD, "catalog.json"), path.join(worldDir, "catalog.json"));
    await cp(path.join(WORLD, "sheets"), path.join(worldDir, "sheets"), { recursive: true });
    return { refDirs: [{ from: path.join(KIT, "guides"), to: "guides" }, { from: styleDir, to: "style" }, { from: kitDir, to: "kit" }, { from: worldDir, to: "world" }, { from: path.join(KIT, "core"), to: "core" }] };
  }
  if (!three && seed === "film") {
    return { refDirs: [{ from: path.join(KIT, "guides"), to: "guides" }, { from: path.join(KIT, "styles", style), to: "style" }, { from: path.join(KIT, "core"), to: "core" }] };
  }
  const guides = path.join(scratch, "guides");
  const styleDir = path.join(scratch, "style");
  for (const d of [guides, styleDir]) await mkdir(d, { recursive: true });
  await cp(path.join(KIT, "guides", "DIRECTOR.md"), path.join(guides, "DIRECTOR.md"));
  await cp(three ? path.join(KIT_3D, "style", "STYLE.md") : path.join(KIT, "styles", style, "STYLE.md"), path.join(styleDir, "STYLE.md"));
  const refDirs = [{ from: guides, to: "guides" }, { from: styleDir, to: "style" }];
  if (!three || seed !== "film") return { refDirs };

  // 3D drawing: its own technique guide, the demo, the kit it is given, the skills (Blender only), and only the sound part
  // of the library. The two 3D renderers share the style, the poster and the world's lists.
  const own = web ? KIT_WEB : KIT_3D;
  await cp(path.join(own, "guides", "TECHNIQUE.md"), path.join(guides, "TECHNIQUE.md"));
  for (const d of ["pieces", "places"]) await cp(path.join(own, "guides", d), path.join(guides, d), { recursive: true });
  await cp(path.join(own, "style", "DEMO.md"), path.join(styleDir, "DEMO.md"));
  await cp(path.join(KIT_3D, "style", "poster.jpg"), path.join(styleDir, "poster.jpg"));
  await cp(path.join(own, "demo"), path.join(styleDir, "demo"), { recursive: true });
  // What the world holds: its names and pictures, never the model files (the helper puts those in the box itself).
  const world = path.join(scratch, "world");
  await cp(path.join(WORLD, "catalog.json"), path.join(world, "catalog.json"));
  await trimPieces(path.join(world, "catalog.json"), web);
  await cp(path.join(WORLD, "sheets"), path.join(world, "sheets"), { recursive: true });
  if (filmDir) await addKept(world, path.join(filmDir, "kept3d"));
  const core = path.join(scratch, "core");
  await cp(path.join(KIT, "core", "audio"), path.join(core, "audio"), { recursive: true });
  let kit = path.join(KIT_3D, "kit");
  if (web) {
    // The browser kit's fonts are the drawer's business: the AI has nothing to read in them.
    kit = path.join(scratch, "kit");
    await cp(path.join(KIT_WEB, "kit"), kit, { recursive: true, filter: (from) => path.relative(path.join(KIT_WEB, "kit"), from) !== "fonts" });
  }
  return { refDirs: [...refDirs, { from: kit, to: "kit" }, ...(web ? [] : [{ from: path.join(KIT_3D, "skills"), to: "skills" }]), { from: world, to: "world" }, { from: core, to: "core" }] };
}

/**
 * Every 3D film reads the catalogue in full: of each ready piece it keeps only what, the kit method and the guide. The
 * catalogue names the Blender method (water_home); the browser kit's is waterHome.
 */
async function trimPieces(file: string, web: boolean): Promise<void> {
  const catalog = JSON.parse(await readFile(file, "utf8")) as { pieces?: Record<string, { what: string; kit: string; guide: string }> };
  if (!catalog.pieces) return;
  const method = (kit: string) => (web ? kit.replace(/_(\w)/g, (_, c: string) => c.toUpperCase()) : kit);
  catalog.pieces = Object.fromEntries(Object.entries(catalog.pieces).map(([n, { what, kit, guide }]) => [n, { what, kit: method(kit), guide }]));
  await writeFile(file, JSON.stringify(catalog));
}

/** The owner's kept objects, as this film's copy holds them: listed with ours (ours wins on a name), each with its picture. */
async function addKept(world: string, kept: string): Promise<void> {
  const mine = await readFile(path.join(kept, "catalog.json"), "utf8").then((t) => JSON.parse(t) as Record<string, unknown>, () => ({}));
  const names = Object.keys(mine);
  if (!names.length) return;
  const file = path.join(world, "catalog.json");
  const catalog = JSON.parse(await readFile(file, "utf8")) as { objects: Record<string, unknown> };
  catalog.objects = { ...mine, ...catalog.objects };
  await writeFile(file, JSON.stringify(catalog));
  await mkdir(path.join(world, "mine"), { recursive: true });
  for (const n of names) await cp(path.join(kept, `${n}.jpg`), path.join(world, "mine", `${n}.jpg`)).catch(() => undefined);
}
