import { KnownFailure } from "@/server/core/paid-call";
import { frameOf, is720, type FilmSize } from "@/server/core/film-form";
import { loadFilm } from "@/server/db/films";
import { evaluateQa } from "@/server/core/qa";
import { tsxCaptionsStatus } from "@/server/core/tsx-captions";
import { qaFindings, FINDING_DEFAULTS, type Finding } from "@/server/core/qa-findings";
import { probeVideo, ProbeError } from "@/server/render/probe";
import { scanVideo, STILLS } from "@/server/render/qa-scan";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { StageContext } from "@/server/core/stage-handler";
import { promotedPath, type AttemptHandler } from "./attempt";
import { contentBody, LANDSCAPE_SIZE, loadVideo, type StageDeps } from "./deps";

/** The frame size QA expects: the format's own, or 1920x1080 for a video the engine drew in landscape (its tsx content says so). */
export function qaSizeFor(qa: StageContext["config"]["qa"], format: "short" | "long", orientation: unknown): { size: { width: number; height: number }; qaConfig: StageContext["config"]["qa"] } {
  const from = orientation === "landscape" ? LANDSCAPE_SIZE : qa[format];
  const size = { width: from.width, height: from.height };
  return { size, qaConfig: { ...qa, [format]: { ...qa[format], width: size.width, height: size.height } } };
}

const MANGO_MIN_S = 5;
const MANGO_MAX_S = 180;

/** A Mango film is 5 to 180 seconds, tall or wide, whatever the Short and long-video limits say. */
export function mangoQa(qa: StageContext["config"]["qa"], format: "short" | "long"): StageContext["config"]["qa"] {
  return { ...qa, [format]: { ...qa[format], minS: MANGO_MIN_S, maxS: MANGO_MAX_S } };
}

/** A Mango film is checked at the size its brief asked for (1080p or 720p); without one, at the format's 1080p size. */
export function mangoSizeFor(qa: StageContext["config"]["qa"], format: "short" | "long", asked: FilmSize | undefined): ReturnType<typeof qaSizeFor> {
  const base = qaSizeFor(mangoQa(qa, format), format, format === "long" ? "landscape" : undefined);
  if (!asked || !is720(asked)) return base;
  const size = frameOf(asked);
  return { size, qaConfig: { ...base.qaConfig, [format]: { ...base.qaConfig[format], ...size } } };
}

/** Options for the ffmpeg scan findings: the format's own length limits, not the short-video defaults (a 4 minute long video is fine). */
export function qaFindingOpts(qaConfig: StageContext["config"]["qa"], format: "short" | "long", size: { width: number; height: number }, kind?: string) {
  const f = qaConfig[format];
  // film styles are drawn at 24 or 30 frames a second
  return { ...FINDING_DEFAULTS, ...(kind === "mango" ? { fps: [24, 30] } : {}), stillMaxS: 2, width: size.width, height: size.height, minS: f.minS, maxS: f.maxS };
}

/**
 * What the Check step below would block in a finished Mango film, in plain sentences, plus frozen-picture warnings; other warnings are left out. The film's own
 * render asks this, so the AI can fix such a fault before the film reaches the Check, which has no repair of its own.
 */
export async function mangoBlocking(
  file: string,
  o: { signal: AbortSignal; storageRoot: string; attemptDir: string; size?: FilmSize },
  qa: StageContext["config"]["qa"],
  format: "short" | "long",
  probe: typeof probeVideo = probeVideo,
  scan: NonNullable<StageDeps["qaScan"]> = scanVideo,
): Promise<string[]> {
  const where = { storageRoot: o.storageRoot, attemptDir: o.attemptDir };
  try {
    const probed = await probe(file, o.signal, where);
    const { size, qaConfig } = mangoSizeFor(qa, format, o.size);
    const bad = evaluateQa(probed, qaConfig, { expectAudio: true, format }).checks.filter((c) => !c.ok && c.level === "fail");
    const known = new Set(bad.map((c) => c.id));
    const found = qaFindings(await scan(file, o.signal, where), qaFindingOpts(qaConfig, format, size, "mango")).filter((f) => (f.severity === "block" || f.id === "frozen_run") && !known.has(f.id));
    return [...bad.map((c) => c.detail), ...found.map((f) => (f.id === "frozen_run" ? `${f.text} Give it small motion that fits the narration, unless the treatment plans this hold.` : f.text))];
  } catch (e) {
    if (e instanceof ProbeError) return [e.message];
    throw e;
  }
}

/**
 * QA: measures final.mp4 (Task 19 probe), judges it with the QA rules, and on a pass records it as the `video` content
 * version with the SHA-256 of its bytes (hashed while streaming). The owner's video gate hashes that version, so a changed
 * file voids the approval. Two review frames go to the attempt folder and are promoted. A fail is a known failure with the
 * plain reasons; nothing is saved and the owner sees why.
 */
export function qaAttempt(deps: StageDeps): AttemptHandler {
  return async (ctx) => {
    const video = await loadVideo(deps.db, ctx);
    const file = await promotedPath(deps.root, video.id, "final.mp4");
    const run = async <T,>(f: () => Promise<T>): Promise<T> => {
      try { return await f(); } catch (e) { if (e instanceof ProbeError) throw new KnownFailure(e.message); throw e; }
    };
    const probed = await run(() => (deps.probe ?? probeVideo)(file, ctx.signal, { storageRoot: deps.root, attemptDir: ctx.attemptDir }));
    // A code-scene video the engine drew in landscape records it in its tsx content; every other video keeps the format's size.
    const drawn = video.kind === "tsx" ? await contentBody<{ orientation?: unknown }>(deps.db, video.id, "tsx").catch(() => null) : null;
    const mango = video.kind === "mango";
    const { size, qaConfig } = mango ? mangoSizeFor(ctx.config.qa, video.format, (await loadFilm(deps.db, video.id))?.brief.size) : qaSizeFor(ctx.config.qa, video.format, drawn?.orientation);
    const verdict = evaluateQa(probed, qaConfig, { expectAudio: true, format: video.format });

    // Findings: the basic rules first (they own size/duration/audio ids), then the ffmpeg scan when wired. Block = qa_failed.
    const findings: Finding[] = verdict.checks.filter((c) => !c.ok).map((c) => ({ id: c.id, severity: c.level === "fail" ? "block" : "warn", text: c.detail }));
    const files: string[] = ["review-first.png", "review-last.png"];
    if (deps.qaScan) {
      const narration = await contentBody<{ file: string }>(deps.db, video.id, "narration").catch(() => null);
      const narrationFile = narration ? await promotedPath(deps.root, video.id, narration.file).catch(() => undefined) : undefined;
      const scan = await run(() => deps.qaScan!(file, ctx.signal, { storageRoot: deps.root, attemptDir: ctx.attemptDir, narrationFile }));
      const known = new Set(findings.map((f) => f.id));
      findings.push(...qaFindings(scan, qaFindingOpts(qaConfig, video.format, size, video.kind)).filter((f) => f.id !== "all_clear" && !known.has(f.id)));
      files.push(...STILLS);
    }
    if (video.kind === "tsx") {
      const c = await contentBody<{ words?: unknown }>(deps.db, video.id, "captions").catch(() => null);
      const status = tsxCaptionsStatus(Array.isArray(c?.words) ? c.words : undefined);
      if (status !== "in_render") findings.push({ id: "tsx_no_captions", severity: "warn", text: `This code-scene video has no captions: ${status}.` });
    }
    if (findings.length === 0) findings.push({ id: "all_clear", severity: "info", text: "All automatic checks passed." });
    const blocks = findings.filter((f) => f.severity === "block");
    if (blocks.length > 0) throw new KnownFailure(`qa_failed: ${blocks.map((f) => f.text).join("; ")}`);
    await writeFile(path.join(ctx.attemptDir, "qa.json"), JSON.stringify({ findings }, null, 2));
    files.push("qa.json");
    return {
      files,
      content: [{ kind: "video", file: "final.mp4" }],
      result: { checks: verdict.checks.map((c) => ({ id: c.id, ok: c.ok, level: c.level })), warnings: findings.filter((f) => f.severity === "warn").map((f) => f.text), findings },
    };
  };
}
