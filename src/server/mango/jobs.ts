import path from "node:path";
import { z } from "zod";

// What can be asked of a film folder: four fixed tools of the kit and nothing else. Shared by the render helper on this
// computer and the processor container, so both run the same command. Pure: no IO.

export const MANGO_SIZES = ["1080x1920", "1920x1080", "720x1280", "1280x720"] as const;
export type MangoSize = (typeof MANGO_SIZES)[number];

export const mangoJobSchema = z.discriminatedUnion("kind", [
  // clean: drawn without the captions and labels (the Reel cover's pictures)
  z.object({ kind: z.literal("stills"), times: z.array(z.number().finite().min(0).max(600)).min(1).max(24), clean: z.literal(true).optional() }).strict(),
  z.object({ kind: z.literal("video"), fps: z.union([z.literal(24), z.literal(30)]), workers: z.union([z.literal(1), z.literal(2), z.literal(3)]) }).strict(),
  z.object({ kind: z.literal("events") }).strict(),
  z.object({ kind: z.literal("readcheck") }).strict(),
]);
export type MangoJob = z.infer<typeof mangoJobSchema>;

export const mangoRequestSchema = z.object({ videoId: z.uuid(), size: z.enum(MANGO_SIZES), job: mangoJobSchema }).strict();
export type MangoRequest = z.infer<typeof mangoRequestSchema>;

const MINUTE = 60_000;
const SCRIPT = { stills: "still.mjs", video: "video.mjs", events: "events.mjs", readcheck: "readcheck.mjs" } as const;

/** The `node` arguments and wall-clock limit of a job. The film is read from `filmDir`; what it makes goes under `outDir`. */
export function toolRun(kitDir: string, filmDir: string, outDir: string, r: Pick<MangoRequest, "size" | "job">): { args: string[]; timeoutMs: number } {
  const { job } = r;
  const head = [path.join(kitDir, "core/render", SCRIPT[job.kind]), filmDir];
  const size = ["--size", r.size];
  switch (job.kind) {
    case "stills":
      return { args: [...head, ...job.times.map(String), ...size, ...(job.clean ? ["--q", "clean=1"] : []), "--out", path.join(outDir, "stills")], timeoutMs: 5 * MINUTE };
    case "video":
      return { args: [...head, ...size, "--fps", String(job.fps), "--workers", String(job.workers), "--out", path.join(outDir, "video.mp4")], timeoutMs: 45 * MINUTE };
    case "events":
      return { args: [...head, ...size, "--out", path.join(outDir, "events.json")], timeoutMs: 5 * MINUTE };
    case "readcheck":
      return { args: [...head, ...size], timeoutMs: 5 * MINUTE };
  }
}

/** Percent from the video tool's own lines ("w0 60/72  3s" per worker, then "done ..."), else null. `seen` keeps each worker's count. */
export function progressOf(line: string, seen: Map<string, [number, number]>): number | null {
  if (line.startsWith("done ")) return 100;
  const m = /^(w\d) (\d+)\/(\d+) /.exec(line);
  if (!m) return null;
  seen.set(m[1]!, [Number(m[2]), Number(m[3])]);
  const [done, all] = [...seen.values()].reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
  return all > 0 ? Math.floor((100 * done) / all) : null;
}
