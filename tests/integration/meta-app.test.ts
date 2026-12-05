import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateMasterKey, makeKeyring } from "@/server/core/vault-crypto";
import { getMetaAppView, metaAppCreds, saveMetaApp } from "@/server/db/meta-app";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
const ring = makeKeyring(generateMasterKey());
const FB = "1234567890";
const SECRET = "0123456789abcdef0123456789abcdef";
const IG = "9876543210";
const IG_SECRET = "fedcba9876543210fedcba9876543210";
beforeAll(async () => {
  db = await withTestDb();
});
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
});

describe("Meta app storage", () => {
  it("round-trips both pairs through the vault and keeps no secret in the table", async () => {
    expect(await saveMetaApp(db.pool, ring, { appId: FB, secret: SECRET, igAppId: IG, igSecret: IG_SECRET })).toEqual({ ok: true });
    expect(await metaAppCreds(db.pool, ring, "facebook")).toEqual({ appId: FB, secret: SECRET });
    expect(await metaAppCreds(db.pool, ring, "instagram")).toEqual({ appId: IG, secret: IG_SECRET });
    const row = JSON.stringify((await db.ownerPool.query("select * from meta_apps")).rows);
    expect(row).not.toContain(SECRET);
    expect(row).not.toContain(IG_SECRET);
    const names = (await db.ownerPool.query("select name from secrets order by name")).rows.map((r) => r.name);
    expect(names).toEqual(["meta.app.secret", "meta.instagram_app.secret"]);
  });
  it("needs a secret on first save, and a blank secret later keeps the stored one", async () => {
    const first = await saveMetaApp(db.pool, ring, { appId: FB, secret: "" });
    expect(first.ok).toBe(false);
    await saveMetaApp(db.pool, ring, { appId: FB, secret: SECRET });
    expect(await saveMetaApp(db.pool, ring, { appId: "1112223334", secret: "" })).toEqual({ ok: true });
    expect(await metaAppCreds(db.pool, ring, "facebook")).toEqual({ appId: "1112223334", secret: SECRET });
  });
  it("the instagram pair is optional; without it the instagram way has no creds", async () => {
    await saveMetaApp(db.pool, ring, { appId: FB, secret: SECRET });
    expect(await metaAppCreds(db.pool, ring, "instagram")).toBeNull();
    const view = await getMetaAppView(db.pool);
    expect(view).toEqual({ appId: FB, igAppId: null, secretStored: true, igSecretStored: false });
  });
  it("an instagram id without its secret is refused", async () => {
    const r = await saveMetaApp(db.pool, ring, { appId: FB, secret: SECRET, igAppId: IG, igSecret: "" });
    expect(r).toEqual({ ok: false, fieldErrors: { igSecret: expect.any(String) } });
  });
  it("audit rows never contain a secret", async () => {
    await saveMetaApp(db.pool, ring, { appId: FB, secret: SECRET, igAppId: IG, igSecret: IG_SECRET });
    const audit = JSON.stringify((await db.ownerPool.query("select * from audit_log")).rows);
    expect(audit).not.toContain(SECRET);
    expect(audit).not.toContain(IG_SECRET);
  });
});
