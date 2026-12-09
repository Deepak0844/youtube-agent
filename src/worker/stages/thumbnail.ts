import { stat } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import { THUMBNAIL_MAX_BYTES } from "@/server/providers/uploader/youtube";
import { getAsset } from "@/server/db/assets";
import { latestContent } from "@/server/db/videos";
import type { AttemptHandler } from "./attempt";
import { loadVideo, type StageDeps } from "./deps";

/** The title the card shows: the saved upload title, else the first title option, else the topic. Never empty. */
export async function thumbnailTitleFor(db: StageDeps["db"], videoId: string, topic: string): Promise<string> {
  const meta = (await latestContent(db, videoId, "metadata"))?.body as { title?: unknown } | null | undefined;
  if (typeof meta?.title === "string" && meta.title.trim() !== "") return meta.title.trim();
  const titles = (await latestContent(db, videoId, "titles"))?.body as { options?: Array<{ text?: unknown }> } | null | undefined;
  const first = titles?.options?.[0]?.text;
  return typeof first === "string" && first.trim() !== "" ? first.trim() : topic;
}

/**
 * On demand (never in the route): makes the 1280x720 thumbnail of a LONG video in the app. The picture is a moment of the finished
 * film (the owner may name the second), or one of the owner's own pictures; the title is written on it if the owner asked. Free,
 * local, no model call. Saved as thumbnail.png (a second run replaces it) and a new `thumbnail` content version; the gate hashes it.
 */
export function thumbnailAttempt(deps: StageDeps): AttemptHandler {
  return async (ctx) => {
    if (!deps.thumbnails) throw new KnownFailure("The thumbnail maker is not wired, so the thumbnail cannot be made.");
    const video = await loadVideo(deps.db, ctx);
    if (video.format !== "long") throw new KnownFailure("Only a long video has a thumbnail step.");
    const req = await deps.db.query<{ result: { request?: { assetId?: unknown; atS?: unknown; withTitle?: unknown } } | null }>("select result from stage_runs where id = $1", [ctx.claim.stageRunId]);
    const ask = req.rows[0]?.result?.request ?? {};
    let pictureRef: string | undefined;
    if (ask.assetId !== undefined && ask.assetId !== null) {
      const a = typeof ask.assetId === "string" ? await getAsset(deps.db, ask.assetId) : null;
      if (!a || a.deletedAt || a.kind !== "image") throw new KnownFailure("The picture chosen for the thumbnail no longer exists or is not an image. Pick another one.");
      pictureRef = a.storageRef;
    }
    const filmRef = (await latestContent(deps.db, video.id, "video"))?.filePath ?? undefined;
    const atS = typeof ask.atS === "number" && Number.isFinite(ask.atS) ? ask.atS : undefined;
    const topic = (await deps.db.query<{ topic: string }>("select topic from videos where id = $1", [video.id])).rows[0]?.topic ?? "";
    const title = ask.withTitle === false ? undefined : await thumbnailTitleFor(deps.db, video.id, topic);
    const r = await deps.thumbnails.draw(ctx, { outFile: "thumbnail.png", ...(pictureRef ? { pictureRef } : filmRef ? { filmRef } : {}), ...(atS !== undefined && { atS }), ...(title && { title }) });
    // YouTube takes a custom thumbnail of at most 2 MB: refuse a bigger one here, before the owner can approve one that can never be sent.
    const size = (await stat(path.join(ctx.attemptDir, "thumbnail.png"))).size;
    if (size > THUMBNAIL_MAX_BYTES) throw new KnownFailure(`The thumbnail is ${(size / 1048576).toFixed(1)} MB, but YouTube takes at most 2 MB. Pick another moment or picture.`);
    return { files: ["thumbnail.png"], content: [{ kind: "thumbnail", file: "thumbnail.png" }], result: { thumbnail: "thumbnail.png", picture: pictureRef ? "own" : "film", atS: r.atS, title: title !== undefined } };
  };
}
