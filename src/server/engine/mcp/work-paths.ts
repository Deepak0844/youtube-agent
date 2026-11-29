import { lstat } from "node:fs/promises";
import path from "node:path";
import { ToolMessage } from "./protocol";

// Paths an engine tool takes are relative to work/ and checked: no absolute path, no "..", no link anywhere on the way.

/** The absolute path of `rel` inside workDir, or null when it is absolute, climbs out, is empty or has a NUL. */
export function safeWorkPath(workDir: string, rel: string): string | null {
  if (typeof rel !== "string" || rel === "" || rel.includes("\u0000") || path.isAbsolute(rel)) return null;
  const full = path.resolve(workDir, rel);
  return full.startsWith(workDir + path.sep) ? full : null;
}

/** Refuses a path whose file or any folder on the way (inside work/) is a link. */
export async function noLinks(workDir: string, full: string): Promise<void> {
  for (let p = full; p.startsWith(workDir + path.sep); p = path.dirname(p)) {
    const st = await lstat(p).catch(() => null);
    if (st?.isSymbolicLink()) throw new ToolMessage("Links are not allowed in the work folder.");
  }
}
