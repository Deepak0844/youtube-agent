import path from "node:path";
import { z } from "zod";
import { KnownFailure } from "@/server/core/paid-call";
import { MANGO_SIZES, mangoJobSchema, toolRun } from "@/server/mango/jobs";
import { animiArgs, animiJobSchema, animiTimeoutMs } from "@/server/animi/jobs";
import { JOB_LABEL, lockFlags, renderImageName, type HostLimits } from "./runner";

// The pure part of a render: how a job becomes the exact `docker run` arguments of the locked-down render container (ADR 0003, 0009).
// No IO here, so the worker (native) and the render service (compose) build byte-identical commands from the same code.

export const NAME_PREFIX = "aistudio-render-";
export const WORKER_LABEL = "aistudio.worker";
export const WORKER_ID = /^[A-Za-z0-9_.-]{1,64}$/;
/** What the docker CLI may print back from a render. */
export const MAX_OUTPUT_BYTES = 256 * 1024;
// A --mount source is one comma-separated field: a comma, a double quote or a line break could add options. A colon is harmless (a drive letter).
const MOUNT_SAFE = /^[^,"\0\r\n]+$/;

export interface RenderArgsInput {
  name: string;
  limits: { cpus: number; memoryMb: number; pids: number };
  host: HostLimits;
  imageRef: string;
  workerId?: string;
  /** Mount sources: absolute, already checked with mountable() and realDir(). */
  inDir: string;
  outDir: string;
  /** Rewrites /in and /out mount sources to host paths (worker in a container). */
  hostPath?: (p: string) => string;
  /** What runs inside the image. `extra` flags may only add limits to the shared locks. */
  command: { entrypoint: string; args: readonly string[]; extra?: readonly string[] };
}

/** The `docker run` argument list of one render. Builds only; runs nothing. */
const same = (p: string) => p;
export function renderArgs(o: RenderArgsInput): string[] {
  const cmd = o.command;
  return [
    "run", "--rm", "--name", o.name,
    ...lockFlags(o.limits, o.host),
    ...(cmd.extra ?? []),
    "--log-driver", "none",
    "--label", `${JOB_LABEL}=${o.name}`,
    "--label", `${WORKER_LABEL}=${o.workerId && WORKER_ID.test(o.workerId) ? o.workerId : "unknown"}`,
    "--mount", `type=bind,source=${(o.hostPath ?? same)(o.inDir)},target=/in,readonly`,
    "--mount", `type=bind,source=${(o.hostPath ?? same)(o.outDir)},target=/out`,
    "-w", "/tmp",
    "--entrypoint", cmd.entrypoint,
    o.imageRef,
    ...cmd.args,
  ];
}

/**
 * The setting that says where the render service finds the data folder, as the Docker daemon spells it: a plain absolute path, or on Windows
 * a form such as `//c/Users/x`, `/run/desktop/mnt/host/c/Users/x` or `C:/Users/x` (forward slashes only). null = fine, else a plain sentence.
 */
export function mountRootProblem(p: string): string | null {
  if (typeof p !== "string" || !MOUNT_SAFE.test(p)) return "The mount path may not be empty or hold a comma, double quote or line break.";
  const m = /^(?:[A-Za-z]:\/|\/{1,2})/.exec(p);
  if (!m) return "The mount path must start with / or a drive letter and a slash (C:/), with forward slashes only.";
  const parts = p.slice(m[0].length).split("/");
  if (parts.some((s) => s === "" || s === "." || s === "..")) return "The mount path may not end in a slash or hold empty, . or .. parts.";
  return null;
}

export function mountable(p: string): string {
  if (!path.isAbsolute(p) || path.normalize(p) !== p || !MOUNT_SAFE.test(p)) throw new KnownFailure("A render folder has a path that cannot be mounted safely.");
  return p;
}

// ---- the job: what the worker hands over, and what the render service validates ----

export const RENDER_KINDS = ["mango-sound", "mango-render", "mango-animi"] as const;
export type RenderKind = (typeof RENDER_KINDS)[number];

/** Added for film jobs, whose code a model writes: a cap on every file written, and no core dumps. */
const FILM_FLAGS: readonly string[] = ["--ulimit", `fsize=${1024 ** 3}:${1024 ** 3}`, "--ulimit", "core=0:0"];

/** The image of a kind, from the settings of whoever runs it. A job never names an image. */
export function imageFor(kind: RenderKind, env: Record<string, string | undefined>): string {
  // The stop-motion tools live in the sound image (ADR 0018: the one image with Python).
  if (kind === "mango-sound" || kind === "mango-animi") return renderImageName({ RENDER_IMAGE: env.MANGO_SOUND_IMAGE ?? "aistudio-mango-sound:dev" });
  return renderImageName({ RENDER_IMAGE: env.MANGO_RENDER_IMAGE ?? "aistudio-mango-render:dev" });
}

/** A folder inside the storage root, relative to it: no `..`, no `.` segments, no absolute path, no characters that could add mount options. */
const relativeFolder = z.string().min(1).max(200).refine(
  (p) => /^[^:,"\0\r\n]+$/.test(p) && !p.startsWith("/") && !p.endsWith("/") && path.posix.normalize(p) === p && p !== "." && p.split("/").every((seg) => seg !== ".."),
  "not a plain relative folder",
);

const limit = (max: number) => z.number().finite().positive().max(max);

export const renderJobSchema = z
  .object({
    kind: z.enum(RENDER_KINDS),
    /** Container name: the render prefix and a short safe tail. */
    name: z.string().regex(/^aistudio-render-[A-Za-z0-9_.-]{1,60}$/),
    inDir: relativeFolder,
    outDir: relativeFolder,
    worker: z.string().regex(WORKER_ID).optional(),
    /** The engine's render settings; renderPlan only ever lowers them. */
    config: z.object({ timeoutS: limit(7200), cpus: limit(64), memoryMb: limit(65536), pids: limit(4096) }).strict(),
    /** mango-sound only: the frame rate and film grain of the finished file. */
    sound: z.object({ fps: z.union([z.literal(24), z.literal(30)]), grain: z.number().int().min(0).max(4) }).strict().optional(),
    /** mango-render only: which of the four tools, on a film folder that is mounted read-only. */
    film: z.object({ size: z.enum(MANGO_SIZES), job: mangoJobSchema }).strict().optional(),
    /** mango-animi only: which of the fixed stop-motion tools, on a copy of the film folder. */
    animi: animiJobSchema.optional(),
  })
  .strict()
  .superRefine((j, ctx) => {
    if ((j.kind === "mango-render") !== (j.film !== undefined)) ctx.addIssue({ code: "custom", message: "film settings belong to the drawing job", path: ["film"] });
    if ((j.kind === "mango-animi") !== (j.animi !== undefined)) ctx.addIssue({ code: "custom", message: "stop-motion settings belong to the stop-motion job", path: ["animi"] });
    if ((j.kind === "mango-sound") !== (j.sound !== undefined)) ctx.addIssue({ code: "custom", message: "sound settings belong to the sound job", path: ["sound"] });
  });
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
 * limits, the image reference, the absolute folders it resolved, and (worker in a container) a host-path rewrite. The job
 * never names an image, a mount, or a flag: nothing it contains can change what runs.
 */
export function renderPlan(job: Omit<RenderJob, "inDir" | "outDir">, at: { host: HostLimits; imageRef: string; inDir: string; outDir: string; hostPath?: (p: string) => string }): RenderPlan {
  const c = job.config;
  const tool = job.kind === "mango-render" ? toolRun("/opt/mango", "/in", "/out", job.film!) : null;
  // umask 000: what uid 10001 makes inside /out (a stills folder) must be removable by the worker.
  // The runners keep only a run's last 8 lines, so the reading check's failing texts are printed last, each text once.
  const run = job.film?.job.kind === "readcheck"
    ? `out=$(node "$@"); c=$?; printf '%s\\n' "$out" | grep -v '^BAD'; printf '%s\\n' "$out" | awk -F' at ' '/^BAD/ && !seen[$1]++' | head -n 8; exit $c`
    : 'exec node "$@"';
  const command = tool
    ? { entrypoint: "sh", args: ["-c", `umask 000; ${run}`, "node", ...tool.args], extra: FILM_FLAGS }
    : job.kind === "mango-animi"
      ? { entrypoint: "sh", args: ["-c", 'umask 000; exec sh /opt/animi/run.sh "$@"', "sh", ...animiArgs(job.animi!)], extra: FILM_FLAGS } // umask 000: what uid 10001 makes inside /out must be removable by the worker
      : { entrypoint: "sh", args: ["/opt/mango/sound.sh", String(job.sound!.fps), String(job.sound!.grain)], extra: FILM_FLAGS };
  const args = renderArgs({ name: job.name, host: at.host, imageRef: at.imageRef, workerId: job.worker, inDir: at.inDir, outDir: at.outDir, hostPath: at.hostPath, limits: { cpus: c.cpus, memoryMb: c.memoryMb, pids: c.pids }, command });
  const limits = renderLimits(job.kind, c);
  const cap = tool ? tool.timeoutMs : job.kind === "mango-animi" ? animiTimeoutMs(job.animi!) : null;
  return { args, ...limits, ...(cap !== null && { timeoutMs: Math.min(limits.timeoutMs, cap) }) };
}

/** The four engine settings a job carries, picked by name (the wire schema is strict: nothing else may ride along). */
export const renderConfig = (c: { timeoutS: number; cpus: number; memoryMb: number; pids: number }) => ({ timeoutS: c.timeoutS, cpus: c.cpus, memoryMb: c.memoryMb, pids: c.pids });

/** The longest a kind may take (sound 30 min, drawing 45 min; a drawing tool may have less) and output cap of a job, without building the command. */
export function renderLimits(kind: RenderKind, c: RenderJob["config"]): { timeoutMs: number; maxOutputBytes: number } {
  return { timeoutMs: Math.min(c.timeoutS, { "mango-sound": 1800, "mango-render": 2700, "mango-animi": 2700 }[kind]) * 1000, maxOutputBytes: MAX_OUTPUT_BYTES };
}

/** The name of a render container: the render prefix and a short safe tail (the same pattern a job's name must match). */
export const RENDER_NAME = new RegExp(`^${NAME_PREFIX}[A-Za-z0-9_.-]{1,60}$`);

/** Parses `docker ps --format '{{.Names}} {{.Label "aistudio.worker"}}'` into render containers; anything malformed is skipped. */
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
