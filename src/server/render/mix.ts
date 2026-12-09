import type { ChildResult, ChildSpec } from "./child";

// What the voice steps need to run ffmpeg and ffprobe: the child runner (env allow-list, timeout, output cap, process group kill).
export interface MixDeps {
  runChild(spec: ChildSpec): Promise<ChildResult>;
  /** Folder the audio library's file paths are relative to. */
  audioRoot: string;
}
