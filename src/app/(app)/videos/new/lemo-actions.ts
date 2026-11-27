"use server";

import { redirect } from "next/navigation";
import { assertActionOrigin } from "@/lib/auth/action-origin";
import { requireOwner } from "@/lib/auth/require-owner";
import { parseNewLemoForm } from "@/server/core/lemo";
import { recordAudit } from "@/server/db/audit";
import { createLemoVideo } from "@/server/db/lemo-films";
import { getPool } from "@/server/db/pool";
import { listLemoStyles } from "@/server/providers/lemo-helper";
import type { NewVideoState } from "./actions";

// Session first, then the Origin check, then the form. Creating a lemo film starts nothing and spends nothing: the owner starts the session on the video page.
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
    videoId = await createLemoVideo(db, p.value);
    await recordAudit(db, "video.created", { videoId, kind: "lemo", language: p.value.choices.language, sessionId: owner.sessionId });
  } catch {
    return { message: "Could not start the film. Nothing was saved. Try again in a minute." };
  }
  redirect(`/videos/${videoId}?tab=session`);
}
