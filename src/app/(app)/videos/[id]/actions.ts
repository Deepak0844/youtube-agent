"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { assertActionOrigin } from "@/lib/auth/action-origin";
import { requireOwner } from "@/lib/auth/require-owner";
import { BAD_FORM, parseIdForm } from "@/server/core/queue-input";
import { getPool } from "@/server/db/pool";
import type { ActionResult } from "@/server/db/queue-actions";
import { raiseFilmLimit } from "@/server/db/films";
import { forceRerunStageById, rerunStageById } from "@/server/db/video-page-actions";
import { webStageQueue } from "@/server/queue/web-queues";

// Run a failed or cancelled step again. Same guard order as /queue: requireOwner first (the session comes from it), then
// the Origin check, then the form. Cancel and the gate buttons are the /queue actions, embedded as they are.
export type RerunState = Partial<ActionResult>;

export async function rerunStageAction(_prev: RerunState, form: FormData): Promise<RerunState> {
  const owner = await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { ok: false, message: origin };
  const id = parseIdForm(form, "videoId");
  const stage = z.string().max(20).safeParse(form.get("stage"));
  if (!id.ok || !stage.success) return { ok: false, message: BAD_FORM };
  const r = await rerunStageById(getPool(), webStageQueue(), { kind: "session", sessionId: owner.sessionId }, id.value, stage.data);
  refresh();
  return r;
}

// Owner "Re-run this step" for a finished free step (render, voice, sound effects, check). Same guard order.
export async function forceRerunStageAction(_prev: RerunState, form: FormData): Promise<RerunState> {
  const owner = await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { ok: false, message: origin };
  const id = parseIdForm(form, "videoId");
  const stage = z.string().max(20).safeParse(form.get("stage"));
  if (!id.ok || !stage.success) return { ok: false, message: BAD_FORM };
  const r = await forceRerunStageById(getPool(), webStageQueue(), { kind: "session", sessionId: owner.sessionId }, id.value, stage.data);
  refresh();
  return r;
}


/** "Allow ₹100 more" on a film its limit stopped. Same guard order; the amount is fixed here, never read from the form. */
export async function allowFilmMoreAction(_prev: RerunState, form: FormData): Promise<RerunState> {
  const owner = await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { ok: false, message: origin };
  const id = parseIdForm(form, "videoId");
  const limit = z.coerce.number().int().min(50).max(5000).safeParse(form.get("limit"));
  if (!id.ok || !limit.success) return { ok: false, message: BAD_FORM };
  const r = await raiseFilmLimit(getPool(), id.value, limit.data, 100, { kind: "session", sessionId: owner.sessionId });
  refresh();
  return r;
}
