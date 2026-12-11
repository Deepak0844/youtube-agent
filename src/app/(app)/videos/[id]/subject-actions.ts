"use server";

import { refresh } from "next/cache";
import { assertActionOrigin } from "@/lib/auth/action-origin";
import { requireOwner } from "@/lib/auth/require-owner";
import { BAD_FORM, parseIdForm } from "@/server/core/queue-input";
import { getPool } from "@/server/db/pool";
import { changeSubject, requestSubject } from "@/server/db/subject-request";
import { findSubjects } from "@/server/models/subject-search";
import { vaultModelSources } from "@/server/models/vault-sources";
import { webStageQueue } from "@/server/queue/web-queues";
import { storageRoot } from "@/server/storage/paths";

// The subject model picker on the script step. Same guard order as the other video page actions: requireOwner, Origin check,
// then the form. The search runs here (never in the browser), and a picked id is checked again against a fresh search.

export interface SubjectCard { id: string; name: string; author: string; licence: string; triangles: number | null; previewUrl: string | null }
export type SubjectSearchState = { ok?: boolean; message?: string; words?: string; found?: SubjectCard[] };
export type SubjectActionState = { ok?: boolean; message?: string };

const field = (form: FormData, name: string, max: number): string => {
  const v = form.get(name);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
};

/** After requireOwner (each action calls it first): the Origin check, then the form's video id. */
async function checked(form: FormData): Promise<{ ok: true; videoId: string } | { ok: false; message: string }> {
  const origin = await assertActionOrigin();
  if (origin) return { ok: false, message: origin };
  const id = parseIdForm(form, "videoId");
  return id.ok ? { ok: true, videoId: id.value } : { ok: false, message: BAD_FORM };
}

export async function searchSubjectAction(_prev: SubjectSearchState, form: FormData): Promise<SubjectSearchState> {
  await requireOwner();
  const g = await checked(form);
  if (!g.ok) return { ok: false, message: g.message };
  const words = field(form, "words", 120);
  if (!words) return { ok: false, message: "Type a few words that name the subject." };
  const { found, notes } = await findSubjects(words, { sources: vaultModelSources(getPool()), root: storageRoot() });
  const cards = found.map((c): SubjectCard => ({ id: c.id, name: c.name, author: c.author, licence: c.licence, triangles: c.triangles, previewUrl: c.previewUrl?.startsWith("data:image/") ? c.previewUrl : null }));
  return { ok: true, words, found: cards, ...(cards.length === 0 && { message: notes[0] ?? "No usable model found. Try other words, or build it in code." }) };
}

export async function trySubjectAction(_prev: SubjectActionState, form: FormData): Promise<SubjectActionState> {
  await requireOwner();
  const g = await checked(form);
  if (!g.ok) return g;
  const r = await requestSubject(getPool(), webStageQueue(), g.videoId, field(form, "id", 100), field(form, "words", 120), { sources: vaultModelSources(getPool()), root: storageRoot() });
  refresh();
  return r.ok ? { ok: true } : r;
}

async function change(form: FormData, a: Parameters<typeof changeSubject>[2]): Promise<SubjectActionState> {
  const g = await checked(form);
  if (!g.ok) return g;
  const r = await changeSubject(getPool(), g.videoId, a);
  refresh();
  return r.ok ? { ok: true } : r;
}

export async function confirmSubjectAction(_prev: SubjectActionState, form: FormData): Promise<SubjectActionState> {
  await requireOwner();
  return change(form, { do: "confirm" });
}
export async function codeSubjectAction(_prev: SubjectActionState, form: FormData): Promise<SubjectActionState> {
  await requireOwner();
  return change(form, { do: "code", reason: field(form, "reason", 300) });
}
export async function clearSubjectAction(_prev: SubjectActionState, form: FormData): Promise<SubjectActionState> {
  await requireOwner();
  return change(form, { do: "clear" });
}
