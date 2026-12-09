"use server";

import { refresh } from "next/cache";
import { assertActionOrigin } from "@/lib/auth/action-origin";
import { requireOwner } from "@/lib/auth/require-owner";
import { istInputToDate, scheduleProblem } from "@/server/core/instagram-rules";
import { BAD_FORM, parseIdForm } from "@/server/core/queue-input";
import { cancelPost, queueInstagramPost, reschedulePost, saveInstagramText, saveReelCover } from "@/server/db/instagram-posts";
import { getPool } from "@/server/db/pool";
import { storageRoot } from "@/server/storage/paths";

// Instagram tab actions. Same guard order as the other video page actions: requireOwner, Origin check, then the form.
// Every value that reaches Instagram (caption, file hash, cover) is read on the server, never taken from the browser.
export interface IgState { ok?: boolean; message?: string }

const when = (form: FormData): string | null => {
  const v = form.get("when");
  return typeof v === "string" && v.length <= 20 ? v : null;
};

/** Post now (no `when`) or Schedule (`when` = datetime-local, IST). */
export async function queueInstagramPostAction(_prev: IgState, form: FormData): Promise<IgState> {
  await requireOwner();
  const bad = await assertActionOrigin();
  if (bad) return { ok: false, message: bad };
  const video = parseIdForm(form, "videoId");
  const account = parseIdForm(form, "accountId");
  const at = when(form);
  if (!video.ok || !account.ok || at === null) return { ok: false, message: BAD_FORM };
  const again = form.get("again") === "1"; // the owner saw "Already posted" and confirmed anyway
  const r = await queueInstagramPost(getPool(), storageRoot(), at ? { videoId: video.value, accountId: account.value, again, kind: "scheduled", dueAtIst: at } : { videoId: video.value, accountId: account.value, again, kind: "now" }, new Date());
  refresh();
  if (!r.ok) return { ok: false, message: r.error };
  return { ok: true, message: at ? "Scheduled. The app must be running at that time." : "Posting now. This takes a minute or two." };
}

export async function cancelInstagramPostAction(_prev: IgState, form: FormData): Promise<IgState> {
  await requireOwner();
  const bad = await assertActionOrigin();
  if (bad) return { ok: false, message: bad };
  const id = parseIdForm(form, "postId");
  if (!id.ok) return { ok: false, message: BAD_FORM };
  const done = await cancelPost(getPool(), id.value);
  refresh();
  return done ? { ok: true, message: "Cancelled." } : { ok: false, message: "That post has already started or ended." };
}

/** A new time for a waiting or missed post; an empty `when` posts it now. */
export async function rescheduleInstagramPostAction(_prev: IgState, form: FormData): Promise<IgState> {
  await requireOwner();
  const bad = await assertActionOrigin();
  if (bad) return { ok: false, message: bad };
  const id = parseIdForm(form, "postId");
  const at = when(form);
  if (!id.ok || at === null) return { ok: false, message: BAD_FORM };
  const now = new Date();
  if (at) {
    const problem = scheduleProblem(at, now);
    if (problem) return { ok: false, message: problem };
  }
  const done = await reschedulePost(getPool(), id.value, at ? istInputToDate(at)! : now, at ? "scheduled" : "now");
  refresh();
  return done ? { ok: true, message: at ? "New time saved." : "Posting now." } : { ok: false, message: "That post has already started or ended." };
}

/** The cover the owner made on the tab, as a JPEG, kept for posting. */
export async function saveReelCoverAction(_prev: IgState, form: FormData): Promise<IgState> {
  await requireOwner();
  const bad = await assertActionOrigin();
  if (bad) return { ok: false, message: bad };
  const id = parseIdForm(form, "videoId");
  const file = form.get("cover");
  if (!id.ok || !(file instanceof Blob)) return { ok: false, message: BAD_FORM };
  const r = await saveReelCover(storageRoot(), id.value, Buffer.from(await file.arrayBuffer()));
  refresh();
  return r.ok ? { ok: true, message: "Cover saved. Posts from now on use it." } : { ok: false, message: r.error };
}

export async function saveInstagramTextAction(_prev: IgState, form: FormData): Promise<IgState> {
  await requireOwner();
  const bad = await assertActionOrigin();
  if (bad) return { ok: false, message: bad };
  const id = parseIdForm(form, "videoId");
  const [title, caption, hashtags] = ["title", "caption", "hashtags"].map((k) => form.get(k));
  if (!id.ok || typeof title !== "string" || typeof caption !== "string" || typeof hashtags !== "string") return { ok: false, message: BAD_FORM };
  const r = await saveInstagramText(getPool(), id.value, { title, caption, hashtags });
  refresh();
  if (!r.ok) return { ok: false, message: r.error };
  return { ok: true, message: r.waiting ? "Saved. The waiting post uses the new text." : "Saved." };
}
