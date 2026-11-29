import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import { realDir } from "@/server/providers/renderer/run-container";

/** A video's film folder, `<root>/videos/<id>/mango`: it must exist as a plain folder. */
export async function filmDirOf(root: string, videoId: string): Promise<string> {
  if (!/^[0-9a-f-]{36}$/.test(videoId)) throw new KnownFailure("This video has an unusable id.");
  const dir = path.join(root, "videos", videoId, "mango");
  await realDir(dir, "film");
  return dir;
}
