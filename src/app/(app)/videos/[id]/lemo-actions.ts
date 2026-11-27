"use server";

import { refresh } from "next/cache";
import { assertActionOrigin } from "@/lib/auth/action-origin";
import { requireOwner } from "@/lib/auth/require-owner";
import { BAD_FORM, parseIdForm } from "@/server/core/queue-input";
import { recordAudit } from "@/server/db/audit";
import { requestLemoImport } from "@/server/db/lemo-requests";
import { raiseLemoCap, startLemoSession } from "@/server/db/lemo-session";
import { getPool } from "@/server/db/pool";
import type { ActionResult } from "@/server/db/queue-actions";
import { lemoHelperFromEnv, NO_HELPER } from "@/server/providers/lemo-helper";
import { webStageQueue } from "@/server/queue/web-queues";

// The session screen's buttons. Same guard order as the other video page actions: requireOwner, Origin check, then the form.
export type LemoActionState = Partial<ActionResult>;
type Intent = "start" | "resume" | "more" | "stop" | "done";

export async function lemoSessionAction(_prev: LemoActionState, form: FormData): Promise<LemoActionState> {
  const owner = await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { ok: false, message: origin };
  const id = parseIdForm(form, "videoId");
  const intent = form.get("intent") as Intent;
  if (!id.ok || !["start", "resume", "more", "stop", "done"].includes(intent)) return { ok: false, message: BAD_FORM };
  const db = getPool();
  const videoId = id.value;
  const audit = (event: "lemo.session_started" | "lemo.session_resumed" | "lemo.cap_raised" | "lemo.session_stopped" | "lemo.film_done") => recordAudit(db, event, { videoId, sessionId: owner.sessionId });
  const helper = lemoHelperFromEnv();

  if (intent === "done") {
    const r = await requestLemoImport(db, webStageQueue(), videoId);
    if (r.ok) await audit("lemo.film_done");
    refresh();
    return r.ok ? { ok: true, message: "Bringing the film in. The narration approval appears here shortly." } : { ok: false, message: r.message };
  }
  if (intent === "stop") {
    const r = (await helper?.stop(videoId)) ?? { ok: false as const, message: NO_HELPER };
    if (r.ok) await audit("lemo.session_stopped");
    return r.ok ? { ok: true, message: "Stopped. Resume continues the same session." } : { ok: false, message: r.message };
  }
  // The owner ticked a confirmation for more money; the form sends it as its own intent.
  if (intent === "more") {
    if (form.get("confirm") !== "yes") return { ok: false, message: "Tick the box to allow another ₹300." };
    await raiseLemoCap(db, videoId);
    await audit("lemo.cap_raised");
  }
  const r = await startLemoSession(db, helper, videoId, { resume: intent !== "start", appUrl: process.env.APP_URL ?? "http://localhost:3000" });
  if (r.ok) await audit(intent === "start" ? "lemo.session_started" : "lemo.session_resumed");
  return r.ok ? { ok: true, message: "The session is starting." } : { ok: false, message: r.message };
}
