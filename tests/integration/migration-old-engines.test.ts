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
    const want = { tables: [], columns: [], caps: ["video:long", "video:mango"], lemoSwitch: [] };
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

describe("migration 0129", () => {
  const sql = readFileSync("src/server/db/migrations/0129_mango_only.sql", "utf8");
  const q = (text: string, params: unknown[] = []) => db.ownerPool.query(text, params);
  const video = async (kind: string) => (await q("insert into videos (format, kind, language, topic) values ('short', $1, 'en', 't') returning id", [kind])).rows[0].id as string;
  const oldKinds = () => q("alter table videos drop constraint videos_kind_check; alter table videos add constraint videos_kind_check check (kind in ('tsx', 'collage', 'ai', 'montage', 'mango'))");

  it("refuses when a video of another kind was uploaded, and changes nothing", async () => {
    await oldKinds();
    const v = await video("collage");
    await q("insert into uploads (id, video_id, status) values (gen_random_uuid(), $1, 'upload_failed')", [v]);
    await expect(q(sql)).rejects.toThrow(/refusing to delete/);
    expect((await q("select count(*)::int n from videos where id = $1", [v])).rows[0].n).toBe(1);
    await q("delete from uploads where video_id = $1", [v]);
    await q("delete from videos where id = $1", [v]);
  });

  it("deletes the other kinds with their stage runs, keeps Mango films, narrows the kind, drops the old columns and rows, and is safe to run twice", async () => {
    await oldKinds();
    const keep = await video("mango");
    const gone = await Promise.all(["tsx", "collage", "ai", "montage"].map(video));
    const first = (await q("insert into stage_runs (id, video_id, name, input_hash) values (gen_random_uuid(), $1, 'render', 'x') returning id", [gone[0]])).rows[0].id;
    await q("insert into stage_runs (id, video_id, name, input_hash, retry_of) values (gen_random_uuid(), $1, 'qa', 'y', $2)", [gone[0], first]);
    // the rows that block a plain delete: an approval (restrict) and a spend intent (no action) on a removed video
    await q("insert into spend_intents (id, stage_run_id, step_index, tool_call_index, call_key, status) values (gen_random_uuid(), $1, 0, 0, 'k', 'unknown')", [first]);
    await q("insert into approvals (video_id, gate, content_hash, content_versions, decision, decided_by, session_id) values ($1, 'script', $2, '{}'::jsonb, 'approved', 'session', gen_random_uuid())", [gone[1], "a".repeat(64)]);
    const model = (await q("insert into llm_models (provider, model_id, label, is_free, capabilities, endpoint_kind, enabled) values ('x', 'm0129', 'x', true, '{}', 'local', true) returning id")).rows[0].id;
    await q("insert into llm_routes (stage, model_id) values ('build_tsx', $1), ('titles', $1) on conflict (stage) do update set model_id = excluded.model_id", [model]);
    await q("insert into media_routes (kind, scope, provider) values ('voice', 'kind:tsx', 'edge'), ('voice', 'kind:collage', 'edge'), ('voice', 'kind:ai', 'edge') on conflict (kind, scope) do nothing");
    await q("insert into budgets (scope, cap_micro_usd) values ('video:tsx', 1), ('video:collage', 1), ('draft_run', 1), ('eval', 1) on conflict (scope) do nothing");
    await q("insert into settings (key, value) values ('tracks.enabled', '{\"tsx\": true}'::jsonb) on conflict (key) do update set value = excluded.value");
    await q("insert into settings (key, value) values ('ai.previous_routes', $1::jsonb) on conflict (key) do update set value = excluded.value", [JSON.stringify({ draft: null, build_tsx: null, titles: null })]);
    await q(sql);
    await q(sql);
    expect((await q("select id from videos where id = any($1::uuid[])", [[keep, ...gone]])).rows.map((r) => r.id)).toEqual([keep]);
    expect((await q("select count(*)::int n from stage_runs where video_id = any($1::uuid[])", [gone])).rows[0].n).toBe(0);
    await expect(q("insert into videos (format, kind, language, topic) values ('short', 'tsx', 'en', 't')")).rejects.toThrow(/videos_kind_check/);
    const cols = await q("select table_name || '.' || column_name as c from information_schema.columns where (table_name, column_name) in (('videos', 'kind_origin'), ('youtube_channels', 'default_style'), ('llm_models', 'draft_mode'))");
    expect(cols.rows).toEqual([]);
    expect((await q("select to_regclass('llm_eval_runs') as t")).rows[0].t).toBeNull();
    expect((await q("select scope from budgets where scope in ('video:tsx', 'video:collage', 'draft_run', 'eval')")).rows).toEqual([]);
    expect((await q("select key from settings where key = 'tracks.enabled'")).rows).toEqual([]);
    expect((await q("select value from settings where key = 'ai.previous_routes'")).rows[0].value).toEqual({ titles: null });
    expect((await state()).caps).toEqual(["video:long", "video:mango"]);
    expect((await q("select count(*)::int n from approvals where video_id = any($1::uuid[])", [gone])).rows[0].n).toBe(0);
    expect((await q("select count(*)::int n from spend_intents where stage_run_id = $1", [first])).rows[0].n).toBe(0);
    expect((await q("select stage from llm_routes where model_id = $1", [model])).rows).toEqual([{ stage: "titles" }]);
    expect((await q("select scope from media_routes where scope like 'kind:%' order by scope")).rows.map((r) => r.scope)).toEqual(["kind:ai"]);
  });
});

describe("migration 0130", () => {
  const sql = readFileSync("src/server/db/migrations/0130_mango_breaker_stages.sql", "utf8");
  const stages = async () => (await db.ownerPool.query("select value from settings where key = 'breaker.stages'")).rows[0].value;
  it("moves the old default breaker list to the Mango steps, keeps a list the owner changed, drops the old rows, and is safe to run twice", async () => {
    expect(await stages()).toEqual(["draft", "look", "render"]);
    await db.ownerPool.query("update settings set value = '[\"draft\",\"build\",\"voice\"]'::jsonb where key = 'breaker.stages'");
    await db.ownerPool.query("insert into breakers (stage) values ('build'), ('voice'), ('draft') on conflict (stage) do nothing");
    await db.ownerPool.query(sql);
    await db.ownerPool.query(sql);
    expect(await stages()).toEqual(["draft", "look", "render"]);
    expect((await db.ownerPool.query("select stage from breakers order by stage")).rows.map((r) => r.stage)).toEqual(["draft"]);
    await db.ownerPool.query("update settings set value = '[\"draft\"]'::jsonb where key = 'breaker.stages'");
    await db.ownerPool.query(sql);
    expect(await stages()).toEqual(["draft"]);
  });
});
