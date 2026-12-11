import { randomBytes } from "node:crypto";
import { chmod, mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { NotProcessedError } from "@/server/core/error-class";
import { redactLine } from "@/server/core/log-redact";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import type { ContainerRunner } from "@/server/providers/renderer/container-runner";
import { NAME_PREFIX, renderConfig } from "@/server/render/render-job";
import { copyRegular, MAX_VIDEO_BYTES } from "@/server/storage/regular-file";
import type { BlenderRequest } from "./blender-jobs";
import { filmDirOf } from "./film-folder";
import type { MangoJob, MangoRequest } from "./jobs";
import { mixAndJoin } from "./sound";

// Chooses where a film is drawn: the render helper (graphics chip) when it answers and has one, else the processor
// container. The choice is made once per job; a helper that stops mid-job fails the step and the retry chooses again.

export interface HelperHealth {
  gpu: "gpu" | "cpu";
  renderer: string;
  missing: string[];
  /** 3D films; absent from a helper installed before there were any. */
  blender?: { ok: boolean; version: string; reason: string };
}
export type HelperEvent = { t: "progress"; pct: number } | { t: "line"; s: string };
export interface Helper {
  health(): Promise<HelperHealth>;
  run(req: MangoRequest | BlenderRequest, on: (e: HelperEvent) => void, signal: AbortSignal): Promise<{ code: number | null; timedOut: boolean; error?: string }>;
}

/** The helper of this computer, or null when it is not set up (both settings are needed). */
export function helperFromEnv(env: Record<string, string | undefined>, doFetch: typeof fetch = fetch): Helper | null {
  const url = env.RENDER_HELPER_URL?.trim().replace(/\/+$/, "");
  const token = env.RENDER_HELPER_TOKEN?.trim();
  if (!url || !token) return null;
  const headers = { authorization: `Bearer ${token}` };
  return {
    async health() {
      const res = await doFetch(`${url}/v1/health`, { headers, redirect: "error", signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error("health refused");
      return (await res.json()) as HelperHealth;
    },
    async run(req, on, signal) {
      const res = await doFetch(`${url}/v1/jobs`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(req), redirect: "error", signal });
      if (res.status === 400) throw new KnownFailure("The render helper refused this film folder.");
      if (!res.ok || !res.body) throw new Error("job refused");
      const decoder = new TextDecoder();
      let buf = "";
      let end: { code: number | null; timedOut: boolean; error?: string } | null = null;
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buf += decoder.decode(chunk, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const text = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!text) continue; // heartbeat
          const e = JSON.parse(text) as HelperEvent | { t: "end"; code: number | null; timedOut: boolean; error?: string };
          if (e.t === "end") end = e;
          else on(e);
        }
      }
      if (!end) throw new Error("no end");
      return end;
    },
  };
}

export interface Drawn {
  where: "gpu" | "cpu";
  /** What was made, relative to the film folder. */
  files: string[];
  /** 0, or for the reading-time check 1 (some text fails) or 2 (could not be checked). */
  code: number;
  /** The tool's last lines. */
  lines: string[];
}

const OUTPUT: Record<MangoJob["kind"], string | null> = { video: "video.mp4", events: "events.json", stills: "stills", readcheck: null };
const STILL = /^t_[0-9.]{1,12}\.jpg$/;
/** Beside the stills: what the subject loader reported for each frame. */
export const SUBJECT_REPORT = "subject-report.json";
const MAX_REPORT = 1024 * 1024;
/** A still is named from its time (t_<time>.jpg): two decimals keep every name short and plain, so none is dropped. */
export const stillTime = (t: number): number => Math.round(t * 100) / 100;

export function mangoRenderer(deps: { root: string; helper: Helper | null; runner: ContainerRunner; workerId?: string }) {
  async function where(): Promise<{ where: "gpu" | "cpu"; reason: string }> {
    const cpu = (why: string) => ({ where: "cpu" as const, reason: `Processor (slower): ${why}.` });
    if (!deps.helper) return cpu("the render helper is not set up");
    let h: HelperHealth;
    try {
      h = await deps.helper.health();
    } catch {
      return cpu("the render helper does not answer");
    }
    if (h.missing.length > 0) return cpu(`the helper is missing ${h.missing.join(", ")}`);
    return h.gpu === "gpu" ? { where: "gpu", reason: "Graphics chip (helper)" } : cpu("the helper found no graphics chip");
  }

  async function listed(filmDir: string, job: MangoJob): Promise<string[]> {
    const out = OUTPUT[job.kind];
    if (out === null) return [];
    if (job.kind !== "stills") return [out];
    return (await readdir(path.join(filmDir, out))).filter((f) => STILL.test(f)).sort().map((f) => `stills/${f}`);
  }

  async function inContainer(ctx: StageContext, req: MangoRequest, filmDir: string) {
    // A new name every time: on a Mac, a folder removed and made again under the same name can look gone inside the container
    // (half of quick jobs failed to write their output that way).
    const outDir = path.join(ctx.attemptDir, `draw-out-${randomBytes(4).toString("hex")}`);
    try {
      await mkdir(outDir, { mode: 0o700 });
      await chmod(outDir, 0o777); // the container runs as uid 10001; this folder holds nothing else
      const name = `${NAME_PREFIX}${ctx.claim.stageRunId.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 36)}-${randomBytes(4).toString("hex")}`;
      const { r, tail } = await deps.runner.run(ctx, {
        kind: "mango-render", name, inDir: filmDir, outDir, film: { size: req.size, job: req.job },
        config: renderConfig({ ...ctx.config.render, timeoutS: 2700 }), ...(deps.workerId !== undefined && { worker: deps.workerId }),
      });
      if (r.aborted) throw ctx.signal.reason ?? new Error("drawing aborted");
      const timedOut = r.timedOut;
      if (r.truncated) throw new KnownFailure("The drawing step printed too much output and was stopped.");
      const ok = r.code === 0 && !timedOut;
      const out = OUTPUT[req.job.kind];
      if (ok && out !== null) {
        // Only the expected files come out, as plain files: a link or anything else is left behind and removed.
        const take = (from: string, to: string) => copyRegular(from, to, MAX_VIDEO_BYTES).then(() => true, () => false);
        if (req.job.kind === "stills") {
          await mkdir(path.join(filmDir, "stills"), { recursive: true });
          for (const f of (await readdir(path.join(outDir, "stills")).catch(() => [])).filter((x) => STILL.test(x))) {
            await take(path.join(outDir, "stills", f), path.join(filmDir, "stills", f));
          }
          // What the page said about the subject model, for the app's own check (subject-check.ts): a plain file, small.
          await copyRegular(path.join(outDir, "stills", SUBJECT_REPORT), path.join(filmDir, "stills", SUBJECT_REPORT), MAX_REPORT).catch(() => undefined);
        } else if (!(await take(path.join(outDir, out), path.join(filmDir, out)))) {
          throw new KnownFailure(`The drawing step made no usable ${out}.`);
        }
      }
      return { code: r.code, timedOut, lines: tail };
    } finally {
      await rm(outDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  return {
    where,
    async run(ctx: StageContext, req: MangoRequest): Promise<Drawn> {
      const filmDir = await filmDirOf(deps.root, req.videoId);
      const out = OUTPUT[req.job.kind];
      const clear = async () => { if (out) await rm(path.join(filmDir, out), { recursive: true, force: true }); };
      await clear(); // nothing from an earlier try may pass for this one's
      const place = (await where()).where;
      let done = false;
      try {
        let r: { code: number | null; timedOut: boolean; lines: string[] };
        if (place === "gpu") {
          const lines: string[] = [];
          // The reading-time check prints its failing texts among the passing ones: they are kept apart, or the early ones
          // fall off the end of the tail. A text that fails many times (a running counter) is kept once.
          const failing = new Map<string, string>();
          let end: Awaited<ReturnType<Helper["run"]>>;
          try {
            end = await deps.helper!.run(req, (e) => {
              if (e.t === "progress") return ctx.progress?.(e.pct);
              const s = redactLine(e.s).slice(0, 300);
              ctx.log(`draw: ${s}`);
              lines.push(s);
              if (lines.length > 40) lines.shift();
              const text = req.job.kind === "readcheck" && s.startsWith("BAD") ? s.split(" at ")[0]! : null;
              if (text !== null && failing.size < 40 && !failing.has(text)) failing.set(text, s);
            }, ctx.signal);
          } catch (e) {
            if (ctx.signal.aborted) throw ctx.signal.reason ?? new Error("drawing aborted");
            if (e instanceof KnownFailure) throw e;
            throw new NotProcessedError("The render helper stopped. Press retry.");
          }
          if (end.error) throw new NotProcessedError("The render helper could not run the job. Press retry.");
          r = { ...end, lines: failing.size > 0 ? [...failing.values()] : lines };
        } else r = await inContainer(ctx, req, filmDir);
        if (r.timedOut) throw new KnownFailure("The drawing step took too long and was stopped.");
        const answered = r.code === 0 || (req.job.kind === "readcheck" && (r.code === 1 || r.code === 2));
        // all the kept lines go with it: the cause can be further back than the three in the message
        if (!answered) throw Object.assign(new KnownFailure(`The drawing step failed (exit ${r.code}). Last lines: ${r.lines.slice(-3).join(" | ")}`.slice(0, 600)), { lines: r.lines });
        const files = await listed(filmDir, req.job);
        done = true;
        return { where: place, files, code: r.code!, lines: r.lines };
      } finally {
        if (!done) await clear().catch(() => undefined);
      }
    },
    /** Stills of a page in `dir` (not a film folder), always in the processor container: the subject's pieces pictures. */
    async drawDir(ctx: StageContext, dir: string, times: number[], size: MangoRequest["size"]): Promise<string[]> {
      const job = { kind: "stills" as const, times };
      await rm(path.join(dir, "stills"), { recursive: true, force: true });
      const r = await inContainer(ctx, { videoId: "00000000-0000-0000-0000-000000000000", size, job }, dir);
      if (r.timedOut) throw new KnownFailure("The pieces pictures took too long and were stopped.");
      if (r.code !== 0) throw new KnownFailure(`The pieces pictures could not be drawn (exit ${r.code}). Last lines: ${r.lines.slice(-3).join(" | ")}`.slice(0, 600));
      return (await listed(dir, job)).map((f) => path.join(dir, f));
    },
    /** Sound and join: `<film>/video.mp4` plus the film's own sound script, in the sound container. */
    async finish(ctx: StageContext, videoId: string, o: { fps: 24 | 30; grain: number }): Promise<{ finalPath: string; mixPath: string }> {
      return mixAndJoin(ctx, { runner: deps.runner, filmDir: await filmDirOf(deps.root, videoId), ...o, ...(deps.workerId !== undefined && { workerId: deps.workerId }) });
    },
  };
}
