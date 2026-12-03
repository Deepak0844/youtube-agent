import { cp, mkdir } from "node:fs/promises";
import path from "node:path";
import type { FilmStyle } from "@/server/core/film-form";
import type { WorkspaceSeeds } from "@/server/engine/workspace";
import { isBlender } from "./prompts";
import type { AiRequest } from "./steps";

// The read-only files a film's AI run gets, laid out in a scratch folder. The treatment gets no demo: it is not there
// at all.

const KIT = path.resolve("engine-kit/mango");
const KIT_3D = path.resolve("engine-kit/blender");
const WORLD = path.resolve("engine-kit/cartoon-world");

export async function seedsFor(seed: AiRequest["seed"], scratch: string, style: FilmStyle): Promise<WorkspaceSeeds> {
  const three = isBlender(style);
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

  // 3D drawing: its own technique guide, the demo, the kit it is given, the skills, and only the sound part of the library.
  await cp(path.join(KIT_3D, "guides", "TECHNIQUE.md"), path.join(guides, "TECHNIQUE.md"));
  for (const f of ["DEMO.md", "poster.jpg"]) await cp(path.join(KIT_3D, "style", f), path.join(styleDir, f));
  await cp(path.join(KIT_3D, "demo"), path.join(styleDir, "demo"), { recursive: true });
  // What the world holds: its names and pictures, never the model files (the helper puts those in the box itself).
  const world = path.join(scratch, "world");
  await cp(path.join(WORLD, "catalog.json"), path.join(world, "catalog.json"));
  await cp(path.join(WORLD, "sheets"), path.join(world, "sheets"), { recursive: true });
  const core = path.join(scratch, "core");
  await cp(path.join(KIT, "core", "audio"), path.join(core, "audio"), { recursive: true });
  return { refDirs: [...refDirs, { from: path.join(KIT_3D, "kit"), to: "kit" }, { from: path.join(KIT_3D, "skills"), to: "skills" }, { from: world, to: "world" }, { from: core, to: "core" }] };
}
