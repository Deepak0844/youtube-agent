import { cp, mkdir } from "node:fs/promises";
import path from "node:path";
import type { WorkspaceSeeds } from "@/server/engine/workspace";
import type { AiRequest } from "@/server/mango/steps";
import type { AnimiStyleId } from "./jobs";

// The read-only files a stop-motion film's AI run gets. The research and the treatment read only the directing guide and the style's
// description; the drawing run gets every guide, the style's folder (description, prompt templates, reference pictures) and the sound
// part of the library for mix.py.

const KIT = path.resolve("engine-kit/animi");
const MANGO = path.resolve("engine-kit/mango");

export async function animiSeeds(seed: AiRequest["seed"], scratch: string, style: AnimiStyleId): Promise<WorkspaceSeeds> {
  const styleDir = path.join(KIT, "styles", style);
  if (seed === "film") {
    const core = path.join(scratch, "core");
    await mkdir(core, { recursive: true });
    await cp(path.join(MANGO, "core", "audio"), path.join(core, "audio"), { recursive: true });
    return { refDirs: [{ from: path.join(KIT, "references"), to: "guides" }, { from: styleDir, to: "style" }, { from: core, to: "core" }] };
  }
  const guides = path.join(scratch, "guides");
  const own = path.join(scratch, "style");
  await mkdir(guides, { recursive: true });
  await mkdir(own, { recursive: true });
  await cp(path.join(KIT, "references", "directing.md"), path.join(guides, "directing.md"));
  await cp(path.join(styleDir, "STYLE.md"), path.join(own, "STYLE.md"));
  return { refDirs: [{ from: guides, to: "guides" }, { from: own, to: "style" }] };
}
