"use server";

import { refresh } from "next/cache";
import { assertActionOrigin } from "@/lib/auth/action-origin";
import { requireOwner } from "@/lib/auth/require-owner";
import { objectNames } from "@/server/core/film-view";
import { BAD_FORM, parseIdForm } from "@/server/core/queue-input";
import { recordAudit } from "@/server/db/audit";
import { getPool } from "@/server/db/pool";
import type { ActionResult } from "@/server/db/queue-actions";
import { keepObject, removeKept } from "@/server/storage/model-library";
import { storageRoot } from "@/server/storage/paths";

// SECURITY CONTROL: the only two ways the owner's object library changes. Same guard order as the other video page
// actions: requireOwner, Origin check, then the form.
export type ObjectState = Partial<ActionResult>;

const nameOf = (form: FormData): string | null => objectNames([form.get("name")])[0] ?? null;

/** Keeps one of the objects this video's finished film built, for later films. */
export async function keepObjectAction(_prev: ObjectState, form: FormData): Promise<ObjectState> {
  const owner = await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { ok: false, message: origin };
  const id = parseIdForm(form, "videoId");
  const name = nameOf(form);
  if (!id.ok || !name) return { ok: false, message: BAD_FORM };
  const db = getPool();
  const latest = async () => (await db.query<{ id: string; status: string; result: { objects?: unknown } | null }>("select id, status, result from stage_runs where video_id = $1 and name = 'render' order by created_at desc, id desc limit 1", [id.value])).rows[0];
  const run = await latest();
  const made = run?.status === "succeeded" ? objectNames(run.result?.objects) : [];
  const kept = await keepObject(storageRoot(), id.value, name, made, async () => {
    const now = await latest();
    return now?.id === run?.id && now?.status === run?.status;
  }).catch(() => ({ ok: false as const, error: "It could not be kept. Try again." }));
  if (!kept.ok) return { ok: false, message: kept.error };
  await recordAudit(db, "object.kept", { videoId: id.value, name, sessionId: owner.sessionId });
  refresh();
  return { ok: true, message: "Kept. New films can use it." };
}

/** Takes one object out of the library. Films that have started keep their own copy. */
export async function removeObjectAction(_prev: ObjectState, form: FormData): Promise<ObjectState> {
  const owner = await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { ok: false, message: origin };
  const name = nameOf(form);
  if (!name) return { ok: false, message: BAD_FORM };
  const removed = await removeKept(storageRoot(), name).catch(() => null);
  if (!removed) return { ok: false, message: removed === null ? "The list of kept objects cannot be read, so nothing was removed." : "There is no kept object of that name." };
  await recordAudit(getPool(), "object.removed", { name, sessionId: owner.sessionId });
  refresh();
  return { ok: true, message: "Removed." };
}
