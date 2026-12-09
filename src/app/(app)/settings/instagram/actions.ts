"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth/require-owner";
import { confirmAccount, disconnectAccount, startMetaConnect } from "@/server/db/instagram-accounts";
import { loadKeyring } from "@/server/db/master-key";
import { saveMetaApp } from "@/server/db/meta-app";
import { getPool } from "@/server/db/pool";
import { vaultStatus } from "@/server/db/vault";
import type { MetaSaveState } from "./state";

// Bounds work on absurd input; the validators give the real message for anything shorter.
const MAX_RAW = 1000;
const text = (form: FormData, name: string): string | null => {
  const v = form.get(name);
  if (v === null) return "";
  return typeof v === "string" && v.length <= MAX_RAW ? v : null;
};

// Never returns, logs or audits a submitted secret.
export async function saveMetaAppAction(_prev: MetaSaveState, form: FormData): Promise<MetaSaveState> {
  await requireOwner();
  const appId = text(form, "appId");
  const secret = text(form, "secret");
  const igAppId = text(form, "igAppId");
  const igSecret = text(form, "igSecret");
  if (appId === null || secret === null || igAppId === null || igSecret === null) return { status: "error", message: "Enter text only." };
  const pool = getPool();
  const vault = await vaultStatus(pool, loadKeyring).catch(() => ({ status: "unreadable" as const }));
  if (vault.status !== "ok") return { status: "error", message: "The vault is not ready, so nothing was saved. Fix the vault key first." };
  const r = await saveMetaApp(pool, loadKeyring, { appId, secret, igAppId, igSecret });
  if (!r.ok) return { status: "error", fieldErrors: r.fieldErrors };
  refresh();
  return { status: "saved", message: "Saved. The secrets are in the vault and cannot be shown again." };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Connect and Reconnect are the same step: a fresh login. redirect() throws, so it stays outside any try block.
export async function connectInstagramAction(form: FormData): Promise<void> {
  const { sessionId } = await requireOwner();
  const way = form.get("way") === "instagram" ? "instagram" : "facebook";
  const r = await startMetaConnect(getPool(), loadKeyring, { sessionId, appUrl: process.env.APP_URL, way });
  redirect(r.ok ? r.url : `/settings/instagram?error=${r.reason}`);
}

export async function disconnectInstagramAction(form: FormData): Promise<void> {
  await requireOwner();
  const id = form.get("id");
  if (typeof id === "string" && UUID_RE.test(id)) await disconnectAccount(getPool(), id);
  refresh();
}

export async function confirmInstagramAction(form: FormData): Promise<void> {
  await requireOwner();
  const id = form.get("id");
  if (typeof id === "string" && UUID_RE.test(id)) await confirmAccount(getPool(), id);
  refresh();
}
