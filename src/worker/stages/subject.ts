import { copyFile, mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { boxDir } from "@/server/box/box";
import { cleanText, slimInBox } from "@/server/box/model-tools";
import type { Box } from "@/server/box/plan";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { ToolMessage } from "@/server/engine/mcp/protocol";
import { layPiecesPage } from "@/server/mango/anything-renderer";
import { modelCache, type KeptModel } from "@/server/models/cache";
import type { SourceDeps } from "@/server/models/sources";
import type { Subject, SubjectModel } from "@/server/models/subject";
import { pickOffered } from "@/server/models/subject-search";
import { videoIdOf, type AttemptHandler } from "./attempt";

// On demand (never in the route): prepares the model the owner picked on the script step. The app downloads it, the box slims
// it (pieces kept apart), and the pieces page is drawn from three sides so the owner can see which piece is which.

const ID = /^(sketchfab|nasa|polyhaven):([\w-]{1,80})$/;
const SIDES = ["front", "side", "back"] as const;
const GONE = "That model is no longer offered. Search again.";
export const STOPPED = "Preparing that model stopped. Try again or pick another.";

export interface SubjectStageDeps {
  root: string;
  box: Box;
  sources: SourceDeps;
  subjects: { load(videoId: string): Promise<Subject | null>; save(videoId: string, s: Subject): Promise<void> };
  /** The pieces page in `dir` drawn at 0, 1 and 2 s: the three still files, in time order. */
  drawPieces(ctx: StageContext, dir: string): Promise<string[]>;
}

export function subjectAttempt(d: SubjectStageDeps): AttemptHandler {
  return async (ctx) => {
    const videoId = videoIdOf(ctx);
    const cur = await d.subjects.load(videoId);
    if (cur?.status !== "trying" || cur.stageRunId !== ctx.claim.stageRunId) throw new KnownFailure("This model is no longer being prepared.");
    // Saved only while this run's pick is still the one being prepared.
    const settle = async (s: Subject) => {
      const now = await d.subjects.load(videoId);
      if (now?.status === "trying" && now.stageRunId === ctx.claim.stageRunId) await d.subjects.save(videoId, s);
    };
    const cache = modelCache(d.root);
    let started = false;
    try {
      const kept = cur.id.startsWith("kept:");
      const base = kept ? cur.id.slice(5) : cur.id;
      const m = ID.exec(base);
      if (!m) throw new ToolMessage(GONE);
      // Always slimmed fresh from the source: a kept model may have been slimmed with its pieces glued together.
      const keptMeta = kept ? (await cache.get(base).catch(() => null))?.meta : undefined;
      const cand = keptMeta ? { ...keptMeta, preview: null } : await pickOffered(cur.words, cur.id, { sources: d.sources, root: d.root });
      if (!cand || cand.source === "kept") throw new ToolMessage(GONE);
      await mkdir(boxDir(d.root, videoId), { recursive: true });
      started = true;
      await d.box.start(videoId, ctx.signal).catch((e: unknown) => {
        ctx.signal.throwIfAborted();
        throw new ToolMessage(e instanceof Error ? e.message.slice(0, 400) : "The box could not start.");
      });
      const s = await slimInBox({ box: d.box, videoId, root: d.root, signal: ctx.signal, sources: d.sources }, cand, `${m[1]}-${m[2]}`);
      let model: SubjectModel;
      try {
        const meta: KeptModel = { id: base, source: cand.source, name: cand.name, licence: cand.licence, author: cand.author, url: cand.url, triangles: s.facts.triangles, bytes: (await stat(s.file)).size, keptAt: new Date().toISOString() };
        const dir = path.join(d.root, "videos", videoId, "subject");
        // The film keeps its own copy of its own slim: the piece numbers below belong to this file. The shared store is only for
        // search, and another film preparing the same model at the same time may replace it.
        await mkdir(dir, { recursive: true });
        const own = path.join(dir, "model.glb");
        await copyFile(s.file, own);
        await cache.put(base, s.file, meta);
        const page = path.join(dir, "page");
        await layPiecesPage(page, own, s.facts.pieces);
        const stills = await d.drawPieces(ctx, page);
        if (stills.length < SIDES.length) throw new KnownFailure("The pieces pictures were not all made. Try again.");
        const pictures: string[] = [];
        for (const [i, side] of SIDES.entries()) {
          await copyFile(stills[i]!, path.join(dir, `${side}.jpg`));
          pictures.push(`videos/${videoId}/subject/${side}.jpg`);
        }
        model = {
          id: base, source: cand.source, name: cleanText(cand.name, 200), author: cleanText(cand.author, 200), licence: cand.licence, url: cleanText(cand.url, 500),
          triangles: s.facts.triangles, size: s.facts.size, pieces: s.facts.pieces, smallPieces: s.facts.smallPieces, pictures,
        };
      } finally {
        await rm(s.dir, { recursive: true, force: true });
      }
      await settle({ status: "ready", model });
      ctx.log(`subject model ready: ${model.name} (${model.source}), ${model.pieces.length} pieces`);
      return { files: [], result: { id: base, pieces: model.pieces.length } };
    } catch (e) {
      if (!(e instanceof ToolMessage || e instanceof KnownFailure)) {
        // Any other end (a network error, a bad file): the pick is settled too, so the film is never stuck at "preparing".
        if (!ctx.signal.aborted) await settle({ status: "failed", id: cur.id, message: STOPPED }).catch(() => undefined);
        throw e;
      }
      await settle({ status: "failed", id: cur.id, message: e.message.slice(0, 600) });
      throw new KnownFailure(e.message.slice(0, 600));
    } finally {
      if (started) await d.box.stop(videoId).catch(() => undefined);
    }
  };
}
