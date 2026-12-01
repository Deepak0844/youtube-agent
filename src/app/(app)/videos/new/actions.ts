"use server";

import { redirect } from "next/navigation";
import { assertActionOrigin } from "@/lib/auth/action-origin";
import { requireOwner } from "@/lib/auth/require-owner";
import { parseFilmForm } from "@/server/core/film-form";
import { startFilm } from "@/server/db/film-create";
import { markIdeaFilmed } from "@/server/db/ideas";
import { getPool } from "@/server/db/pool";
import { markPartFilmed } from "@/server/db/series";
import { webStageQueue } from "@/server/queue/web-queues";

export interface NewFilmState {
  error?: string;
}

// Session first, then the Origin check, then the form. Starting a film spends money, so this is the only way to do it.
export async function startFilmAction(_prev: NewFilmState, form: FormData): Promise<NewFilmState> {
  const owner = await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { error: origin };
  const parsed = parseFilmForm(form);
  if (!parsed.ok) return { error: parsed.message };
  const r = await startFilm(getPool(), webStageQueue(), { kind: "session", sessionId: owner.sessionId }, parsed.value);
  if (!r.ok) return { error: r.message };
  const idea = form.get("idea");
  // The film exists either way: a failed mark only leaves the idea (or series part) waiting.
  if (typeof idea === "string" && /^[0-9a-f-]{36}$/.test(idea)) await markIdeaFilmed(getPool(), idea, r.videoId, owner.sessionId).catch(() => undefined);
  await markPartFilmed(getPool(), form.get("series"), form.get("part"), { title: form.get("partTitle"), oneLine: form.get("partLine") }, r.videoId, owner.sessionId).catch(() => undefined);
  redirect(`/videos/${r.videoId}`);
}
