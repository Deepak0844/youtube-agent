import { lstat } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import { promotedPath, type AttemptHandler } from "./attempt";
import { contentBody, loadVideo, SIZE, type StageDeps } from "./deps";

const isFile = async (f: string) => (await lstat(f).catch(() => null))?.isFile() === true;

/**
 * Render: the renderer turns the scene file into render.mp4. It reads only promoted files and writes only into its attempt
 * folder. A slot in the render semaphore is taken by the dispatcher (handlers.ts), not here. No engine draws video now, so
 * only the dry run (fake renderer) gets here.
 */
export function renderAttempt(deps: StageDeps): AttemptHandler {
  return async (ctx) => {
    const video = await loadVideo(deps.db, ctx);
    const narration = await contentBody<{ file?: unknown }>(deps.db, video.id, "narration");
    if (typeof narration.file !== "string") throw new KnownFailure("The narration record has no audio file. Run the voice step again.");
    const audioFile = await promotedPath(deps.root, video.id, narration.file);
    if (!(await isFile(audioFile))) throw new KnownFailure(`The file ${narration.file} from an earlier stage is missing. Run that stage again.`);
    const sceneFile = await promotedPath(deps.root, video.id, "scene.json");
    if (!(await isFile(sceneFile))) throw new KnownFailure("The file scene.json from an earlier stage is missing. Run that stage again.");
    const r = await deps.renderer.render(ctx, { sceneFile, audioFile, outFile: "render.mp4", size: SIZE });
    if (path.dirname(path.resolve(r.outPath)) !== path.resolve(ctx.attemptDir)) throw new KnownFailure("The renderer wrote outside its attempt folder.");
    return { files: ["render.mp4"], result: { rendered: "render.mp4", image: r.image ?? null } };
  };
}
