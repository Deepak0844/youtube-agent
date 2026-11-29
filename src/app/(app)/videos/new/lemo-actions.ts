"use server";

import { redirect } from "next/navigation";
import { assertActionOrigin } from "@/lib/auth/action-origin";
import { requireOwner } from "@/lib/auth/require-owner";
import { parseNewLemoForm } from "@/server/core/lemo";
import { recordAudit } from "@/server/db/audit";
import { createLemoVideo } from "@/server/db/lemo-films";
import { startLemoSession } from "@/server/db/lemo-session";
import { getPool } from "@/server/db/pool";
import { listLemoStyles } from "@/server/storage/lemo-folder";
import { lemoHelperFromEnv, NO_HELPER } from "@/server/providers/lemo-helper";

export type NewVideoState = { message?: string };

// Session first, then the Origin check, then the form. Creating a lemo film starts its session (hands-off): that is when spending begins, up to the
// film's limit. If the Mac is busy, the worker starts it when the running film ends.
export async function createLemoAction(_prev: NewVideoState, form: FormData): Promise<NewVideoState> {
  const owner = await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { message: origin };
  const p = parseNewLemoForm(form);
  if (!p.ok) return { message: p.message };
  if (!(await listLemoStyles()).some((s) => s.slug === p.value.choices.style)) return { message: "Pick a style from the list." };
  const db = getPool();
  const { channelId } = p.value;
  if (channelId !== null && !(await db.query("select 1 from youtube_channels where channel_id = $1", [channelId])).rowCount) return { message: "That channel is not connected." };
  let videoId: string;
  try {
    videoId = await createLemoVideo(db, { ...p.value, handsOff: true });
    await recordAudit(db, "video.created", { videoId, kind: "lemo", language: p.value.choices.language, sessionId: owner.sessionId });
  } catch {
    return { message: "Could not start the film. Nothing was saved. Try again in a minute." };
  }
  // Best effort, so the session is usually running when the page opens; the worker's watcher starts it otherwise.
  const started = await startLemoSession(db, lemoHelperFromEnv(), videoId, { resume: false, appUrl: process.env.APP_URL ?? "http://localhost:3000" }).catch(() => null);
  if (started?.ok) await recordAudit(db, "lemo.session_started", { videoId, sessionId: owner.sessionId });
  redirect(`/videos/${videoId}?tab=session`);
}

export type RecommendState = { picks?: Array<{ slug: string; why: string }>; message?: string };

/** "Recommend style": asks the Mac which three installed styles suit the topic. Creates nothing. */
export async function recommendStylesAction(topic: string, notes: string): Promise<RecommendState> {
  await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { message: origin };
  if (typeof topic !== "string" || typeof notes !== "string" || !topic.trim()) return { message: "Write a topic first." };
  const helper = lemoHelperFromEnv();
  if (!helper) return { message: NO_HELPER };
  const picks = await helper.recommend(topic.trim().slice(0, 200), notes.slice(0, 2000), await listLemoStyles());
  return picks ? { picks } : { message: "No suggestion came back. Check that the Mac helper is running, then try again." };
}
