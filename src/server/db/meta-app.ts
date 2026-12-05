// DB side of the owner's Meta app. Secrets are written ONLY to the vault; the table holds the ids. Nothing here returns a
// secret except metaAppCreds, which only the login code uses (never a page).
import type pg from "pg";
import { IG_APP_SECRET_NAME, META_SECRET_NAME, validateMetaAppId, validateMetaAppSecret } from "@/server/core/meta-app";
import type { Keyring } from "@/server/core/vault-crypto";
import { recordAudit } from "@/server/db/audit";
import { getSecret, putSecret } from "@/server/db/vault";

type Ring = Keyring | (() => Keyring);
const keyringOf = (r: Ring) => (typeof r === "function" ? r() : r);

export interface MetaAppInput { appId: string; secret: string; igAppId?: string; igSecret?: string }
export type MetaFieldErrors = Partial<Record<keyof MetaAppInput, string>>;
export type MetaSaveResult = { ok: true } | { ok: false; fieldErrors: MetaFieldErrors };
export interface MetaAppView { appId: string; igAppId: string | null; secretStored: boolean; igSecretStored: boolean }

export async function getMetaAppView(db: Pick<pg.Pool, "query">): Promise<MetaAppView | null> {
  const { rows } = await db.query<{ app_id: string; ig_app_id: string | null; fb: boolean; ig: boolean }>(
    `select app_id, ig_app_id, exists (select 1 from secrets where name = $1) fb, exists (select 1 from secrets where name = $2) ig from meta_apps`,
    [META_SECRET_NAME, IG_APP_SECRET_NAME],
  );
  const r = rows[0];
  return r ? { appId: r.app_id, igAppId: r.ig_app_id, secretStored: r.fb, igSecretStored: r.ig } : null;
}

/** A blank secret keeps the stored one. The instagram pair is optional, but an instagram id needs its secret. One transaction. */
export async function saveMetaApp(pool: pg.Pool, ring: Ring, input: MetaAppInput): Promise<MetaSaveResult> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select pg_advisory_xact_lock(hashtext('meta_app'))");
    const has = async (n: string) => ((await c.query("select 1 from secrets where name = $1", [n])).rowCount ?? 0) > 0;
    const errors: MetaFieldErrors = {};
    const id = validateMetaAppId(input.appId);
    if (!id.ok) errors.appId = id.error;
    let secret: string | undefined;
    if (input.secret.trim() !== "") {
      const s = validateMetaAppSecret(input.secret);
      if (s.ok) secret = s.value;
      else errors.secret = s.error;
    } else if (!(await has(META_SECRET_NAME))) errors.secret = "Paste the app secret.";
    let igId: string | null = null;
    let igSecret: string | undefined;
    if ((input.igAppId ?? "").trim() !== "") {
      const i = validateMetaAppId(input.igAppId ?? "");
      if (i.ok) igId = i.value;
      else errors.igAppId = i.error;
      if ((input.igSecret ?? "").trim() !== "") {
        const s = validateMetaAppSecret(input.igSecret ?? "");
        if (s.ok) igSecret = s.value;
        else errors.igSecret = s.error;
      } else if (!(await has(IG_APP_SECRET_NAME))) errors.igSecret = "Paste the Instagram app secret.";
    }
    if (Object.keys(errors).length > 0) {
      await c.query("rollback");
      return { ok: false, fieldErrors: errors };
    }
    const ringNow = keyringOf(ring);
    if (secret !== undefined) await putSecret(c, ringNow, META_SECRET_NAME, secret);
    if (igSecret !== undefined) await putSecret(c, ringNow, IG_APP_SECRET_NAME, igSecret);
    await c.query(
      `insert into meta_apps (app_id, ig_app_id) values ($1, $2)
       on conflict (one_row) do update set app_id = excluded.app_id, ig_app_id = excluded.ig_app_id, updated_at = now()`,
      [id.ok ? id.value : "", igId],
    );
    await recordAudit(c, "meta_app.saved", { secretChanged: secret !== undefined, instagramApp: igId !== null });
    await c.query("commit");
    return { ok: true };
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** The pair for one login way, or null when it is not set up. For the login code only. */
export async function metaAppCreds(db: Pick<pg.Pool, "query">, ring: Ring, way: "facebook" | "instagram"): Promise<{ appId: string; secret: string } | null> {
  const { rows } = await db.query<{ app_id: string; ig_app_id: string | null }>("select app_id, ig_app_id from meta_apps");
  const appId = way === "facebook" ? rows[0]?.app_id : rows[0]?.ig_app_id;
  if (!appId) return null;
  try {
    return { appId, secret: await getSecret(db, keyringOf(ring), way === "facebook" ? META_SECRET_NAME : IG_APP_SECRET_NAME) };
  } catch {
    return null;
  }
}
