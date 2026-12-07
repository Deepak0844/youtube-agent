"use server";

import { refresh } from "next/cache";
import { assertActionOrigin } from "@/lib/auth/action-origin";
import { requireOwner } from "@/lib/auth/require-owner";
import { parseIdeaForm } from "@/server/core/ideas";
import { evidenceDeps, proveIdea } from "@/server/db/idea-evidence";
import { addIdea, dismissIdea, dismissUnproven, ideaChannels, seriesFromIdea, setChannelType } from "@/server/db/ideas";
import { loadKeyring } from "@/server/db/master-key";
import { getPool } from "@/server/db/pool";
import { defaultGoogleHttp } from "@/server/db/youtube-channels";

export interface IdeaFormState {
  ok?: boolean;
  error?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const text = (f: FormData, k: string): string => (typeof f.get(k) === "string" ? (f.get(k) as string) : "");

// Every action: session first, then the Origin check, then the form. Failures return fixed sentences; idea text is never echoed.
export async function addIdeaAction(_prev: IdeaFormState, form: FormData): Promise<IdeaFormState> {
  const owner = await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { error: origin };
  const p = parseIdeaForm(form);
  if (!p.ok) return { error: p.message };
  const channel = text(form, "channel");
  if (channel && !/^[A-Za-z0-9_-]{1,64}$/.test(channel)) return { error: "Pick a channel from the list." };
  const db = getPool();
  const r = await addIdea(db, { kind: "session", sessionId: owner.sessionId }, p.value, channel || null);
  if (!r.ok) return { error: r.message };
  // One search for proof, with the picked channel's sign-in (a general idea borrows the first). The idea stays if it fails.
  try {
    const channels = await ideaChannels(db);
    const ch = channels.find((c) => c.channelId === channel) ?? channels[0];
    if (ch) await proveIdea(db, evidenceDeps(db, loadKeyring, defaultGoogleHttp, ch), r.id, p.value.topic, ch.type);
  } catch {
    // listed as "No proof yet"
  }
  refresh();
  return { ok: true };
}

export async function dismissIdeaAction(_prev: IdeaFormState, form: FormData): Promise<IdeaFormState> {
  const owner = await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { error: origin };
  const id = text(form, "id");
  if (!UUID.test(id)) return { error: "That idea is no longer waiting." };
  const r = await dismissIdea(getPool(), { kind: "session", sessionId: owner.sessionId }, id);
  if (!r.ok) return { error: r.message };
  refresh();
  return { ok: true };
}

export async function dismissUnprovenAction(_prev: IdeaFormState, _form: FormData): Promise<IdeaFormState> {
  const owner = await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { error: origin };
  await dismissUnproven(getPool(), { kind: "session", sessionId: owner.sessionId });
  refresh();
  return { ok: true };
}

export async function setChannelTypeAction(_prev: IdeaFormState, form: FormData): Promise<IdeaFormState> {
  const owner = await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { error: origin };
  const row = text(form, "row");
  if (!UUID.test(row) || !(await setChannelType(getPool(), row, text(form, "type"), "owner", owner.sessionId))) return { error: "Type a channel type, such as Explainer, Kids or Cooking." };
  refresh();
  return { ok: true };
}

export async function createSeriesFromIdeaAction(_prev: IdeaFormState, form: FormData): Promise<IdeaFormState> {
  const owner = await requireOwner();
  const origin = await assertActionOrigin();
  if (origin) return { error: origin };
  const id = text(form, "id");
  if (!UUID.test(id)) return { error: "That series idea is no longer waiting." };
  const r = await seriesFromIdea(getPool(), { kind: "session", sessionId: owner.sessionId }, id);
  if (!r.ok) return { error: r.message };
  refresh();
  return { ok: true };
}
