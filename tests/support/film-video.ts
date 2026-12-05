import { randomUUID } from "node:crypto";
import type pg from "pg";
import { createFilm } from "@/server/db/films";
import { createVideoRow, type VideoInput } from "@/server/db/videos";

/** A video the pipeline moves: every video is a Mango film now, and a Mango video with no film row does nothing. */
export async function filmVideo(db: pg.Pool, input: VideoInput): Promise<Awaited<ReturnType<typeof createVideoRow>>> {
  const v = await createVideoRow(db, input);
  await createFilm(db, v.id, { topic: input.topic, size: input.format === "long" ? "1920x1080" : "1080x1920", seconds: [30, 60], lang: input.language === "ta" ? "ta" : "en" }, 400, randomUUID());
  return v;
}
