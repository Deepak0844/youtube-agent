"use server";

import { redirect } from "next/navigation";
import { assertActionOrigin } from "@/lib/auth/action-origin";
import { requireOwner } from "@/lib/auth/require-owner";
import { parseFilmForm, STORY_THEMES, TOPIC_MAX, type StoryTheme } from "@/server/core/film-form";
import { chooseHooks, HOOKS_MIN_USABLE, hookPrompt, type HookChoice } from "@/server/core/hook-suggest";
import { parseStoryIdeas, STORY_IDEAS_MIN_USABLE, storyIdeasPrompt, type StoryIdea } from "@/server/core/story-ideas";
import { createInsightsModel } from "@/server/db/insights-model";
import { ModelUnavailable } from "@/server/db/insights";
import { loadKeyring } from "@/server/db/master-key";
import { defaultModelDeps } from "@/server/llm/default-deps";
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
  const r = await startFilm(getPool(), webStageQueue(), { kind: "session", sessionId: owner.sessionId }, parsed.value, undefined,
    form.get("series") ? { seriesId: form.get("series"), partNo: form.get("part"), title: form.get("partTitle"), oneLine: form.get("partLine") } : undefined);
  if (!r.ok) return { error: r.message };
  const idea = form.get("idea");
  // The film exists either way: a failed mark only leaves the idea (or series part) waiting.
  if (typeof idea === "string" && /^[0-9a-f-]{36}$/.test(idea)) await markIdeaFilmed(getPool(), idea, r.videoId, owner.sessionId).catch(() => undefined);
  await markPartFilmed(getPool(), form.get("series"), form.get("part"), { title: form.get("partTitle"), oneLine: form.get("partLine") }, r.videoId, owner.sessionId).catch(() => undefined);
  redirect(`/videos/${r.videoId}`);
}

export type SuggestHooksResult = { ok: true; hooks: HookChoice[] } | { ok: false; message: string };

const HOOKS_CAP_USD = 0.1;
/** Counts into the call's period, so "write again" is a new paid call and a double click is the same one. */
const ATTEMPT = /^[0-9]$/;

// Owner session and Origin first. One model call on the "Titles and insights" route, capped at $0.10, booked like the weekly review.
export async function suggestHooksAction(form: FormData): Promise<SuggestHooksResult> {
  await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { ok: false, message: origin };
  const g = (k: string) => (typeof form.get(k) === "string" ? (form.get(k) as string).trim() : "");
  const lang = g("lang");
  const request = g("requestId");
  const attempt = g("hookAttempt") || "0";
  if (!g("topic") || g("topic").length > TOPIC_MAX) return { ok: false, message: "Enter a topic first." };
  if (lang !== "en" && lang !== "ta") return { ok: false, message: "Pick English or Tamil." };
  if (!/^[0-9a-f-]{36}$/.test(request) || !ATTEMPT.test(attempt)) return { ok: false, message: "Reload the page and try again." };
  const niche = (["objects", "tech", "science-history", "money"] as const).find((n) => n === g("niche"));
  const p = hookPrompt({ topic: g("topic"), lang, ...(niche ? { niche } : {}), ...(g("notes") ? { notes: g("notes").slice(0, 1000) } : {}) });
  try {
    const db = getPool();
    const out = await createInsightsModel(db, () => defaultModelDeps(db, loadKeyring)).run({ kind: "hooks", prompt: p.user, system: p.system, maxUsd: HOOKS_CAP_USD, period: `${request}:${attempt}` });
    const hooks = chooseHooks(out.text, g("topic"));
    return hooks.length >= HOOKS_MIN_USABLE ? { ok: true, hooks } : { ok: false, message: "The model gave fewer than two usable hooks. Press Suggest hooks again." };
  } catch (e) {
    return { ok: false, message: e instanceof ModelUnavailable ? `Hooks are not available: ${e.message}.` : "Writing hooks failed. Try again." };
  }
}

export type SuggestStoryIdeasResult = { ok: true; ideas: StoryIdea[] } | { ok: false; message: string };

// Same rules as the hooks: owner session, Origin check, one capped model call booked like the weekly review. The only inputs are
// the theme (a fixed list) and the language.
export async function suggestStoryIdeasAction(form: FormData): Promise<SuggestStoryIdeasResult> {
  await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { ok: false, message: origin };
  const g = (k: string) => (typeof form.get(k) === "string" ? (form.get(k) as string).trim() : "");
  const theme = STORY_THEMES.find((t) => t.id === g("theme"))?.id as StoryTheme | undefined;
  const lang = g("lang");
  const request = g("requestId");
  const attempt = g("storyAttempt") || "0";
  if (!theme) return { ok: false, message: "Pick a story theme first." };
  if (lang !== "en" && lang !== "ta") return { ok: false, message: "Pick English or Tamil." };
  if (!/^[0-9a-f-]{36}$/.test(request) || !ATTEMPT.test(attempt)) return { ok: false, message: "Reload the page and try again." };
  const p = storyIdeasPrompt({ theme, lang });
  try {
    const db = getPool();
    const out = await createInsightsModel(db, () => defaultModelDeps(db, loadKeyring)).run({ kind: "stories", prompt: p.user, system: p.system, maxUsd: HOOKS_CAP_USD, period: `${request}:s${attempt}` });
    const ideas = parseStoryIdeas(out.text);
    return ideas.length >= STORY_IDEAS_MIN_USABLE ? { ok: true, ideas } : { ok: false, message: "The model gave fewer than two usable ideas. Press Suggest story ideas again." };
  } catch (e) {
    return { ok: false, message: e instanceof ModelUnavailable ? `Story ideas are not available: ${e.message}.` : "Writing story ideas failed. Try again." };
  }
}
