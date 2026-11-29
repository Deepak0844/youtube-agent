import type { StageContext } from "@/server/core/stage-handler";

// No engine draws video now (the new one is being built); only the dry run's fake renderer implements this.
export interface RenderArgs {
  sceneFile: string;
  /** The promoted narration audio. */
  audioFile?: string;
  /** A plain file name, never a path. */
  outFile: string;
  size: { width: number; height: number };
}

export interface Renderer {
  /** Makes an mp4 inside ctx.attemptDir. `image`: what ran (the render image id when pinned). */
  render(ctx: StageContext, a: RenderArgs): Promise<{ outPath: string; image?: string }>;
}
