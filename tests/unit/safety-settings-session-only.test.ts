import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { ENGINE_KEYS } from "@/server/core/engine-config";
import { SAFETY_KEYS, SETTINGS } from "@/server/core/settings-registry";
import { setSetting, type Actor } from "@/server/db/settings";
import { gateById } from "@/server/core/gates";
import { expectSessionRequired, expectTokenCannotPass, type GateAct } from "../support/gate-invariants";
import { SESSION_WRITER_IMPORT_ALLOW, SETTINGS_IMPORT_ALLOW, scanSettingsWrites } from "../support/settings-write-scan";

// Doc 02 4.6 / Doc 07: safety settings (policy.require_evidence, policy.allow_public, network.local_services, ...) can be
// changed ONLY by a logged-in session, never by an API token, the system or a job. This is also the suite for the
// `allow_public` gate in tests/support/gate-invariants.ts (its flag is the safety setting policy.allow_public).
// The database-level twin lives in tests/integration/safety-settings-session-only.test.ts.

// A pool that fails loudly on any use: the refusal must happen BEFORE the database is touched.
function untouchablePool(): { pool: pg.Pool; touched: () => number } {
  let n = 0;
  const boom = () => {
    n++;
    throw new Error("DB TOUCHED");
  };
  return { pool: { connect: boom, query: boom } as unknown as pg.Pool, touched: () => n };
}

// Every non-session actor we can think of, including near-misses of "session" and a missing actor.
const NOT_SESSION = ["token", "system", "job", "worker", "anonymous", "SESSION", "session ", " session", "sessionx", "", undefined, null];

// The `allow_public` gate IS the safety setting policy.allow_public, so its gate-harness suite drives the real setSetting.
// (This setting has no content hash: the stale-hash and voided-by-change helpers do not apply and are not run.)
describe("allow_public gate (policy.allow_public) through the gate harness", () => {
  const act: GateAct = async ({ actor }) => {
    const client = { query: async () => ({ rows: [] }), release: () => {} };
    const pool = { connect: async () => client, query: async () => ({ rows: [] }) } as unknown as pg.Pool;
    try {
      await setSetting(pool, "policy.allow_public", true, { actor: actor as Actor });
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: (err as Error).message };
    }
  };
  it("only a session passes the gate; a token, system, job or anonymous actor cannot", async () => {
    await expectSessionRequired(gateById("allow_public"), act);
    await expectTokenCannotPass(gateById("allow_public"), act);
  });
});

describe("the registry's safety keys", () => {
  it("cannot be silently demoted: the keys Doc 02 names stay safety", () => {
    for (const k of ["policy.require_evidence", "policy.allow_public", "network.local_services", ...ENGINE_KEYS]) {
      expect(SAFETY_KEYS as string[], `${k} must stay a safety key`).toContain(k);
    }
  });
  it("SAFETY_KEYS is exactly the registry rows marked safety", () => {
    expect([...SAFETY_KEYS].sort()).toEqual(
      Object.entries(SETTINGS)
        .filter(([, d]) => d.safety)
        .map(([k]) => k)
        .sort(),
    );
  });
});

describe("setSetting refuses every non-session actor on every safety key", () => {
  for (const key of SAFETY_KEYS) {
    it(`${key}`, async () => {
      for (const actor of NOT_SESSION) {
        const { pool, touched } = untouchablePool();
        // a VALID value, so the refusal can only be about the actor
        await expect(setSetting(pool, key, SETTINGS[key].default, { actor: actor as Actor }), `${key} / ${String(actor)}`).rejects.toThrow(/logged-in session/);
        expect(touched(), `${key} / ${String(actor)}: database touched before the refusal`).toBe(0);
      }
      await expect(setSetting(untouchablePool().pool, key, SETTINGS[key].default, undefined as never)).rejects.toThrow();
    });
  }
});

describe("no code path in src writes a safety setting as anything but a session", () => {
  const SRC = path.resolve("src");
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(path.join(d, n)).isDirectory() ? walk(path.join(d, n)) : [path.join(d, n)]));
  const rel = (f: string) => path.relative(path.resolve("."), f).split(path.sep).join("/");

  it("real sources (TypeScript AST scan)", () => {
    const bad = walk(SRC)
      .filter((f) => /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(f))
      .flatMap((f) => scanSettingsWrites(rel(f), readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });

  it("the import allow-lists are explicit maps of file to permitted names (a new importer must be added here on purpose)", () => {
    // file -> the only names it may import. llm-models reads network.local_services (getSetting) and uses the Actor type.
    expect(SETTINGS_IMPORT_ALLOW).toEqual({
      "src/server/db/engine-config.ts": ["getStoredSettings"],
      "src/server/db/posting-times.ts": ["getSetting", "setSessionSettings"],
      "src/server/db/llm-models.ts": ["getSetting", "Actor"],
      "src/server/db/claude-code.ts": ["getSetting", "setSessionSettings", "Actor"],
      "src/server/db/system-settings.ts": ["getSetting", "getStoredSettings", "setSessionSettings"],
      "src/server/db/asset-settings.ts": ["getSetting"],
      "src/server/db/pipeline.ts": ["getSetting"],
      "src/server/db/notify.ts": ["getSetting"],
      "src/server/db/backup.ts": ["getSetting", "setSessionSettings"],
      "src/server/db/fx-rate.ts": ["getSetting", "setSessionSettings"],
      "src/server/db/notify-settings.ts": ["getSetting", "setSessionSettings"],
      "src/server/db/publish.ts": ["getSetting"],
      "src/server/db/upload-actions.ts": ["getSetting"],
      "src/server/db/queue-data.ts": ["getSetting"],
      "src/server/db/ingest-jobs.ts": ["getSetting"],
      "src/server/db/comments.ts": ["getSetting"],
      "src/worker/stages/voice-for.ts": ["getSetting"],
      "src/worker/stages/stt-for.ts": ["getSetting"], // reads the VoiceStudio address (read only), same as narration
      "src/server/llm/default-deps.ts": ["getSetting"],
    });
    for (const names of Object.values(SETTINGS_IMPORT_ALLOW)) expect(names).not.toContain("setSetting");
    expect(SESSION_WRITER_IMPORT_ALLOW).toEqual({
      "src/app/(app)/settings/system/actions.ts": ["saveEngineNumbers", "saveLocalServices", "saveSystemSettings", "saveUploadSwitches"],
      "src/app/(app)/settings/providers/voice-actions.ts": ["saveVoiceServer"],
      "src/app/(app)/settings/assets/actions.ts": ["saveAssetSettings"],
      "src/app/(app)/engagement/actions.ts": ["saveUploadSwitches"],
      "src/app/(app)/settings/policies/actions.ts": ["saveUploadSwitches"],
      "src/app/(app)/settings/schedule/actions.ts": ["saveSchedulerSettings"],
      "src/app/(app)/targets/actions.ts": ["saveTargetSettings"],
    });
    for (const names of [...Object.values(SETTINGS_IMPORT_ALLOW), ...Object.values(SESSION_WRITER_IMPORT_ALLOW)]) expect(names.length).toBeGreaterThan(0);
  });

  describe("SELF-TEST: the session writers (S-A)", () => {
    const SS = 'import { saveLocalServices } from "@/server/db/system-settings";\n';
    const ST = 'import { setSessionSettings, getSetting } from "@/server/db/settings";\n';
    const ACTIONS = "src/app/(app)/settings/system/actions.ts";
    const SSFILE = "src/server/db/system-settings.ts";
    const w = (src: string, file: string) => scanSettingsWrites(file, src, SETTINGS_IMPORT_ALLOW, SESSION_WRITER_IMPORT_ALLOW);

    it("the real shapes are accepted", () => {
      expect(w(SS + "await saveLocalServices(db, t);", ACTIONS)).toEqual([]);
      expect(w('import { saveLocalServices, saveSystemSettings } from "@/server/db/system-settings";\nawait saveSystemSettings(db, i);', ACTIONS)).toEqual([]);
      expect(w(ST + "await setSessionSettings(db, writes, onChange);\nawait getSetting(db, k);", SSFILE)).toEqual([]);
    });
    it("PROBE: a new file importing a writer is flagged (the reviewer's zz-probe case)", () => {
      expect(w(SS + "await saveLocalServices(db, t);", "src/app/zz-probe/page.tsx")).not.toEqual([]);
      expect(w('import { saveSystemSettings } from "@/server/db/system-settings";', "src/server/zz-probe.ts")).not.toEqual([]);
      expect(w('import { saveLocalServices } from "../../server/db/system-settings";', "src/app/zz/actions.ts")).not.toEqual([]);
    });
    it("readers and types from system-settings stay importable anywhere", () => {
      expect(w('import { loadSystemSettings, type SystemSettingsView } from "@/server/db/system-settings";', "src/app/x/page.tsx")).toEqual([]);
      expect(w('import type { SaveResult } from "@/server/db/system-settings";', "src/app/x/page.tsx")).toEqual([]);
    });
    const bypasses: Record<string, [string, string]> = {
      "writer not on this file's list": ['import { saveSystemSettings } from "@/server/db/system-settings";', "src/app/(app)/settings/system/forms.tsx"],
      "aliased writer": ['import { saveLocalServices as s } from "@/server/db/system-settings";\ns(db, t);', ACTIONS],
      "namespace import of system-settings": ['import * as ss from "@/server/db/system-settings";\nss.saveLocalServices(db, t);', ACTIONS],
      "default import of system-settings": ['import ss from "@/server/db/system-settings";', ACTIONS],
      "writer passed around": [SS + "const f = saveLocalServices;\nf(db, t);", ACTIONS],
      "writer .call": [SS + "await saveLocalServices.call(null, db, t);", ACTIONS],
      "writer element access": ['import * as ss from "@/server/db/system-settings";\nss["saveLocalServices"](db, t);', ACTIONS],
      "writer require": ['const m = require("@/server/db/system-settings");', "src/app/x/actions.ts"],
      "writer dynamic import": ['const m = await import("@/server/db/system-settings");', "src/app/x/actions.ts"],
      "writer re-export": ['export { saveLocalServices } from "@/server/db/system-settings";', ACTIONS],
      "writer export star": ['export * from "@/server/db/system-settings";', "src/app/x/index.ts"],
      "setSessionSettings in an unlisted file": [ST + "await setSessionSettings(db, w, f);", "src/app/x/actions.ts"],
      "setSessionSettings aliased": ['import { setSessionSettings as w } from "@/server/db/settings";\nw(db, a, b);', SSFILE],
      "setSessionSettings passed around": [ST + "const w = setSessionSettings;", SSFILE],
      "setSessionSettings wrong argument count": [ST + "await setSessionSettings(db, writes);", SSFILE],
      "setSessionSettings .apply": [ST + "await setSessionSettings.apply(null, [db, w, f]);", SSFILE],
      "setSessionSettings element access": ['import * as s from "@/server/db/settings";\ns["setSessionSettings"](db, w, f);', SSFILE],
      "settings import not on the file's name list": ['import { setSetting } from "@/server/db/settings";\nawait setSetting(db, k, v, { actor: "session" });', SSFILE],
      "settings namespace import in an allowed file": ['import * as s from "@/server/db/settings";', SSFILE],
      "settings default import": ['import s from "@/server/db/settings";', SSFILE],
    };
    for (const [name, [src, file]] of Object.entries(bypasses)) {
      it(`flags: ${name}`, () => expect(w(src, file), name).not.toEqual([]));
    }
    it("type-only imports of unlisted names are exempt from the name list", () => {
      expect(w('import { type Actor, getSetting } from "@/server/db/settings";', SSFILE)).toEqual([]);
      expect(w('import type { Actor } from "@/server/db/settings";', SSFILE)).toEqual([]);
    });
    it("an alias of a harmless permitted name is fine; an alias of a guarded name is not", () => {
      expect(w('import { getSetting as g } from "@/server/db/settings";', SSFILE)).toEqual([]);
      expect(w('import { setSessionSettings as g } from "@/server/db/settings";', SSFILE)).not.toEqual([]);
    });
    it("a file not in the settings map is flagged for any import", () => {
      expect(w('import { getSetting } from "@/server/db/settings";', "src/app/x/page.tsx")).not.toEqual([]);
    });
  });

  const OK = 'import { setSetting } from "@/server/db/settings";\nawait setSetting(db, k, v, { actor: "session" });';
  const scan = (src: string, file = "src/app/x/actions.ts", allow: Record<string, readonly string[]> = { [file]: ["setSetting"] }) => scanSettingsWrites(file, src, allow);
  const IMP = 'import { setSetting } from "@/server/db/settings";\n';
  const NS = 'import * as s from "@/server/db/settings";\n';

  it("SELF-TEST: the plain session call in an allow-listed file is accepted", () => {
    expect(scan(OK)).toEqual([]);
  });

  describe("SELF-TEST: every bypass is flagged", () => {
    const bypasses: Record<string, string> = {
      "token actor": IMP + 'await setSetting(db, k, v, { actor: "token" });',
      "system actor": IMP + 'await setSetting(db, k, v, { actor: "system" });',
      "variable actor": IMP + "await setSetting(db, k, v, { actor });",
      "opts variable": IMP + "await setSetting(db, k, v, opts);",
      "type-cast actor": IMP + 'await setSetting(db, k, v, { actor: "token" as "session" });',
      "double cast actor": IMP + 'await setSetting(db, k, v, { actor: ("token" as string) as "session" });',
      "cast whole object": IMP + 'await setSetting(db, k, v, { actor: "token" } as { actor: "session" });',
      "extra property": IMP + 'await setSetting(db, k, v, { actor: "session", ...o });',
      "spread before": IMP + 'await setSetting(db, k, v, { ...o, actor: "session" });',
      "aliased import": 'import { setSetting as w } from "@/server/db/settings";\nawait w(db, k, v, { actor: "token" });',
      "alias const": IMP + 'const w = setSetting;\nawait w(db, k, v, { actor: "token" });',
      ".call": NS + 'await s.setSetting.call(null, db, k, v, { actor: "token" });',
      ".apply": IMP + 'await setSetting.apply(null, [db, k, v, { actor: "token" }]);',
      "element access": NS + 'await s["setSetting"](db, k, v, { actor: "token" });',
      "destructure rename": NS + "const { setSetting: w } = s;",
      "dynamic import": 'const m = await import("@/server/db/settings");\nawait m.setSetting(db, k, v, { actor: "token" });',
      require: 'const m = require("@/server/db/settings");',
      "export from": 'export { setSetting } from "@/server/db/settings";',
      "export star": 'export * from "@/server/db/settings";',
    };
    for (const [name, src] of Object.entries(bypasses)) {
      it(name, () => expect(scan(src), name).not.toEqual([]));
    }
    it("a relative import of db/settings from an unlisted file is flagged", () => {
      expect(scan('import { setSetting } from "../../server/db/settings";', "src/app/x/actions.ts", {})).not.toEqual([]);
      expect(scan('import { getSetting } from "./settings";', "src/server/db/other.ts", {})).not.toEqual([]);
    });
    it("an importer that is not on the allow-list is flagged even with a correct call", () => {
      expect(scan(OK, "src/app/x/actions.ts", {})).not.toEqual([]);
    });
    it("a mention in a comment or an unrelated string is not a call", () => {
      expect(scan('// setSetting(db,k,v,{actor:"token"})\nconst s = "setSetting";', "src/lib/a.ts", {})).toEqual([]);
    });
  });

  describe("SELF-TEST: an allowed file may import only its permitted names", () => {
    const F = "src/server/db/llm-models.ts";
    const allow = { [F]: ["getSetting", "Actor"] };
    const at = (src: string) => scanSettingsWrites(F, src, allow);
    it("permitted names pass, aliases of permitted names too", () => {
      expect(at('import { getSetting, type Actor } from "@/server/db/settings";')).toEqual([]);
      expect(at('import { getSetting as g } from "@/server/db/settings";')).toEqual([]);
    });
    it("an allowed file importing setSetting is flagged (even with a correct call)", () => {
      expect(at('import { getSetting, setSetting } from "@/server/db/settings";\nawait setSetting(db, k, v, { actor: "session" });')).not.toEqual([]);
    });
    it("any other name, default, namespace, side-effect import or re-export is flagged", () => {
      for (const src of [
        'import { SETTINGS } from "@/server/db/settings";',
        'import d from "@/server/db/settings";',
        'import * as s from "@/server/db/settings";',
        'import "@/server/db/settings";',
        'import { getSetting } from "@/server/db/settings";\nexport { getSetting } from "@/server/db/settings";',
        'import { setSetting as getSetting } from "@/server/db/settings";',
      ]) expect(at(src), src).not.toEqual([]);
    });
    it("an inherited object key is not an allow-list entry", () => {
      expect(scanSettingsWrites("constructor", 'import { getSetting } from "@/server/db/settings";', {})).not.toEqual([]);
    });
  });

  describe("SELF-TEST: SQL on the settings table outside settings.ts is flagged", () => {
    const sql: Record<string, string> = {
      plain: 'db.query("update settings set value = 1")',
      insert: "db.query(`insert into settings (key) values ($1)`)",
      "public schema": 'db.query("update public.settings set value = 1")',
      quoted: "db.query('update \"settings\" set value = 1')",
      "quoted schema": "db.query('update \"public\".\"settings\" set value = 1')",
      ONLY: 'db.query("UPDATE ONLY settings SET value = 1")',
      "upper case": 'db.query("DELETE FROM SETTINGS")',
      truncate: 'db.query("truncate table settings")',
      newline: 'db.query("update\\n  settings set value = 1")',
      "string built": 'const t = "settings"; db.query("update " + t + " set value = 1")',
      "concat literals": 'db.query("update " + "sett" + "ings set value = 1")',
      "template with expr": "db.query(`update ${schema}.settings set value = 1`)",
      "select (read)": 'db.query("select value from settings")',
    };
    for (const [name, src] of Object.entries(sql)) {
      it(name, () => expect(scanSettingsWrites("src/server/db/other.ts", src, {}), name).not.toEqual([]));
    }
    it("settings.ts itself and unrelated words are not flagged", () => {
      expect(scanSettingsWrites("src/server/db/settings.ts", 'db.query("update settings set value = 1")', {})).toEqual([]);
      expect(scanSettingsWrites("src/ui/nav.ts", 'const label = "Settings"; const href = "/settings/keys";', {})).toEqual([]);
      expect(scanSettingsWrites("src/x.ts", 'db.query("select * from user_settings_cache")', {})).toEqual([]);
    });
  });
});
