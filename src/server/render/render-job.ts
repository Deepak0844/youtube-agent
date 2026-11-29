import path from "node:path";
import { z } from "zod";
import { KnownFailure } from "@/server/core/paid-call";
import { JOB_LABEL, lockFlags, type HostLimits } from "./runner";

// The pure part of a render: how a job becomes the exact `docker run` arguments of the locked-down render container (ADR 0003, 0009).
// No IO here, so the worker (native) and the render service (compose) build byte-identical commands from the same code.

export const NAME_PREFIX = "ytstudio-render-";
export const WORKER_LABEL = "ytstudio.worker";
export const WORKER_ID = /^[A-Za-z0-9_.-]{1,64}$/;
/** What the docker CLI may print back from a render. */
export const MAX_OUTPUT_BYTES = 256 * 1024;
const MOUNT_SAFE = /^[^:,\0\r\n]+$/;

export interface RenderArgsInput {
  name: string;
  limits: { cpus: number; memoryMb: number; pids: number };
  host: HostLimits;
  imageRef: string;
  workerId?: string;
  /** Mount sources: absolute, already checked with mountable() and realDir(). */
  inDir: string;
  outDir: string;
  kitDir?: string;
  /** Rewrites /in and /out mount sources to host paths (worker in a container). */
  hostPath?: (p: string) => string;
}

/** The `docker run` argument list of one render. Builds only; runs nothing. */
const same = (p: string) => p;
export function renderArgs(o: RenderArgsInput): string[] {
  return [
    "run", "--rm", "--name", o.name,
    ...lockFlags(o.limits, o.host),
    "--log-driver", "none",
    "--label", `${JOB_LABEL}=${o.name}`,
    "--label", `${WORKER_LABEL}=${o.workerId && WORKER_ID.test(o.workerId) ? o.workerId : "unknown"}`,
    "-v", `${(o.hostPath ?? same)(o.inDir)}:/in:ro`,
    "-v", `${(o.hostPath ?? same)(o.outDir)}:/out:rw`,
    ...(o.kitDir === undefined ? [] : ["-v", `${o.kitDir}:/opt/render/kit:ro`]),
    "-w", "/tmp",
    "--entrypoint", "node",
    o.imageRef,
    "/opt/render/kit/render-entry.mjs", "/in", "/out/out.png",
  ];
}

export function mountable(p: string): string {
  if (!path.isAbsolute(p) || path.normalize(p) !== p || !MOUNT_SAFE.test(p)) throw new KnownFailure("A render folder has a path that cannot be mounted safely.");
  return p;
}

// ---- the job: what the worker hands over, and what the render service validates ----

export const RENDER_KINDS = ["thumbnail"] as const;
export type RenderKind = (typeof RENDER_KINDS)[number];

/** A folder inside the storage root, relative to it: no `..`, no `.` segments, no absolute path, no characters that could add mount options. */
const relativeFolder = z.string().min(1).max(200).refine(
  (p) => /^[^:,\0\r\n]+$/.test(p) && !p.startsWith("/") && !p.endsWith("/") && path.posix.normalize(p) === p && p !== "." && p.split("/").every((seg) => seg !== ".."),
  "not a plain relative folder",
);

const limit = (max: number) => z.number().finite().positive().max(max);

export const renderJobSchema = z
  .object({
    kind: z.enum(RENDER_KINDS),
    /** Container name: the render prefix and a short safe tail. */
    name: z.string().regex(/^ytstudio-render-[A-Za-z0-9_.-]{1,60}$/),
    inDir: relativeFolder,
    outDir: relativeFolder,
    worker: z.string().regex(WORKER_ID).optional(),
    /** The engine's render settings; renderPlan only ever lowers them. */
    config: z.object({ timeoutS: limit(7200), cpus: limit(64), memoryMb: limit(65536), pids: limit(4096) }).strict(),
  })
  .strict();
export type RenderJob = z.infer<typeof renderJobSchema>;

/** What a renderer hands the ContainerRunner: the same job with its two folders as the absolute paths it already holds. The service adapter turns them into the relative folders of a RenderJob. */
export type RenderRequest = Omit<RenderJob, "inDir" | "outDir"> & { inDir: string; outDir: string };

export interface RenderPlan {
  args: string[];
  timeoutMs: number;
  maxOutputBytes: number;
}

/**
 * The exact `docker run` arguments, wall-clock limit and output cap of one job. `at` holds what only the caller knows: the daemon's
 * limits, the image reference, the absolute folders it resolved, and (native dev only) a kit folder and a host-path rewrite. The job
 * never names an image, a mount, or a flag: nothing it contains can change what runs.
 */
export function renderPlan(job: Omit<RenderJob, "inDir" | "outDir">, at: { host: HostLimits; imageRef: string; inDir: string; outDir: string; kitDir?: string; hostPath?: (p: string) => string }): RenderPlan {
  const c = job.config;
  const args = renderArgs({ name: job.name, host: at.host, imageRef: at.imageRef, workerId: job.worker, inDir: at.inDir, outDir: at.outDir, kitDir: at.kitDir, hostPath: at.hostPath, limits: { cpus: c.cpus, memoryMb: c.memoryMb, pids: c.pids } });
  return { args, ...renderLimits(job.kind, c) };
}

/** The four engine settings a job carries, picked by name (the wire schema is strict: nothing else may ride along). */
export const renderConfig = (c: { timeoutS: number; cpus: number; memoryMb: number; pids: number }) => ({ timeoutS: c.timeoutS, cpus: c.cpus, memoryMb: c.memoryMb, pids: c.pids });

/** The wall-clock limit (at most 300 s) and output cap of a job, without building the command. */
export function renderLimits(_kind: RenderKind, c: RenderJob["config"]): { timeoutMs: number; maxOutputBytes: number } {
  return { timeoutMs: Math.min(c.timeoutS, 300) * 1000, maxOutputBytes: MAX_OUTPUT_BYTES };
}

/** The name of a render container: the render prefix and a short safe tail (the same pattern a job's name must match). */
export const RENDER_NAME = new RegExp(`^${NAME_PREFIX}[A-Za-z0-9_.-]{1,60}$`);

/** Parses `docker ps --format '{{.Names}} {{.Label "ytstudio.worker"}}'` into render containers; anything malformed is skipped. */
export function parseRenderContainers(out: string): Array<{ name: string; worker: string }> {
  const rows: Array<{ name: string; worker: string }> = [];
  for (const line of out.split("\n")) {
    const parts = line.trim().split(" ");
    if (parts.length !== 2) continue;
    const [name, worker] = parts as [string, string];
    if (RENDER_NAME.test(name) && WORKER_ID.test(worker)) rows.push({ name, worker });
  }
  return rows;
}
