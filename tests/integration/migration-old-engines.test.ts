import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTestDb, type TestDb } from "../support/db";

// 0115: what only the removed engines read is gone, and running it again changes nothing.
const SQL = readFileSync("src/server/db/migrations/0115_remove_old_engines.sql", "utf8");
let db: TestDb;
beforeAll(async () => {
  db = await withTestDb();
}, 120_000);
afterAll(() => db.stop());

const state = async () => {
  const one = async (sql: string) => (await db.ownerPool.query<{ v: string }>(sql)).rows.map((r) => r.v).sort();
  return {
    tables: await one("select tablename as v from pg_tables where schemaname = 'public' and tablename in ('lemo_films', 'video_characters')"),
    columns: await one("select column_name as v from information_schema.columns where table_name = 'videos' and (column_name = 'grade' or column_name like 'clip\\_%')"),
    caps: await one("select scope as v from budgets where scope like 'video:%'"),
    lemoSwitch: await one("select 'yes' as v from settings where key = 'notify.events' and value ? 'lemo_needs_you'"),
  };
};

describe("migration 0115", () => {
  it("drops the old tables, columns, spend caps and switch, keeps the other caps, and is safe to run twice", async () => {
    const want = { tables: [], columns: [], caps: ["video:collage", "video:long", "video:mango", "video:tsx"], lemoSwitch: [] };
    expect(await state()).toEqual(want);
    await db.ownerPool.query(SQL);
    expect(await state()).toEqual(want);
  });
});

describe("migration 0116", () => {
  const rename = readFileSync("src/server/db/migrations/0116_rename_engine.sql", "utf8");
  it("moves the cap to the new name, keeps its figure, accepts the new video kind only, and is safe to run twice", async () => {
    await db.ownerPool.query("update budgets set scope = 'video:lemo', cap_micro_usd = 1234 where scope = 'video:mango'"); // as it was before 0116
    await db.ownerPool.query(rename);
    await db.ownerPool.query(rename);
    const cap = await db.ownerPool.query("select scope, cap_micro_usd::text as c from budgets where scope in ('video:lemo', 'video:mango')");
    expect(cap.rows).toEqual([{ scope: "video:mango", c: "1234" }]);
    const def = await db.ownerPool.query<{ d: string }>("select pg_get_constraintdef(oid) as d from pg_constraint where conname = 'videos_kind_check'");
    expect(def.rows[0]!.d).toContain("'mango'");
    expect(def.rows[0]!.d).not.toContain("'lemo'");
  });
});
