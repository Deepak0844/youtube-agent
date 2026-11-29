import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deleteOldEngineVideos } from "../../scripts/delete-old-engine-videos";
import { addContent, createVideoRow } from "@/server/db/videos";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
let root: string;
let backup: string;
beforeAll(async () => {
  db = await withTestDb();
});
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "old-videos-")));
  backup = path.join(root, "backups", "2026-11-29T20-30-00Z");
  mkdirSync(backup, { recursive: true });
  writeFileSync(path.join(backup, "db.dump"), "x");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function seed(): Promise<string[]> {
  const ids: string[] = [];
  for (const kind of ["tsx", "montage", "lemo"] as const) {
    const v = await createVideoRow(db.pool, { format: "short", kind, language: "en", topic: `T ${kind}` });
    await addContent(db.pool, v.id, "outline", { sha256: "a".repeat(64), body: { x: 1 } });
    mkdirSync(path.join(root, "videos", v.id), { recursive: true });
    writeFileSync(path.join(root, "videos", v.id, "final.mp4"), "v");
    ids.push(v.id);
  }
  // an approval: append-only for the app role, so only the owner role can remove it
  await db.ownerPool.query(
    `insert into approvals (video_id, gate, content_hash, content_versions, decision, decided_by, session_id) values ($1, 'script', $2, '{}', 'approved', 'session', gen_random_uuid())`,
    [ids[0], "b".repeat(64)],
  );
  // uploads.video_id has no foreign key: the sweep of plain video_id columns must still find it
  await db.ownerPool.query("insert into uploads (id, video_id, status, youtube_id) values (gen_random_uuid(), $1, 'uploaded', 'yt123abc')", [ids[1]]);
  return ids;
}

const count = async (sql: string) => Number((await db.ownerPool.query<{ n: string }>(sql)).rows[0]?.n ?? 0);
const cutoff = () => new Date(Date.now() + 60_000);

describe("deleteOldEngineVideos", () => {
  it("dry run counts and deletes nothing", async () => {
    const ids = await seed();
    const r = await deleteOldEngineVideos(db.ownerPool, { dryRun: true, backupPath: backup, root, createdBefore: cutoff() });
    expect(r.videos).toBe(3);
    expect(r.files).toBe(3);
    expect(r.published).toEqual([{ id: ids[1], title: "T montage", youtubeUrl: "https://www.youtube.com/watch?v=yt123abc" }]);
    expect(await count("select count(*) as n from videos")).toBe(3);
    for (const id of ids) expect(existsSync(path.join(root, "videos", id))).toBe(true);
  });

  it("refuses without a readable backup", async () => {
    await seed();
    const missing = path.join(root, "backups", "none");
    await expect(deleteOldEngineVideos(db.ownerPool, { dryRun: false, backupPath: missing, root, createdBefore: cutoff() })).rejects.toThrow(
      `No backup found at ${missing}. Run the backup first.`,
    );
    expect(await count("select count(*) as n from videos")).toBe(3);
  });

  it("real run removes rows, approvals and files; a second run deletes nothing", async () => {
    const ids = await seed();
    const r = await deleteOldEngineVideos(db.ownerPool, { dryRun: false, backupPath: backup, root, createdBefore: cutoff() });
    expect(r.videos).toBe(3);
    expect(await count("select count(*) as n from videos")).toBe(0);
    expect(await count("select count(*) as n from approvals")).toBe(0);
    expect(await count("select count(*) as n from video_content")).toBe(0);
    expect(await count("select count(*) as n from uploads")).toBe(0);
    for (const id of ids) expect(existsSync(path.join(root, "videos", id))).toBe(false);
    const again = await deleteOldEngineVideos(db.ownerPool, { dryRun: false, backupPath: backup, root, createdBefore: cutoff() });
    expect(again).toMatchObject({ videos: 0, files: 0 });
  });

  it("leaves videos made after the cutoff alone", async () => {
    await seed();
    const r = await deleteOldEngineVideos(db.ownerPool, { dryRun: false, backupPath: backup, root, createdBefore: new Date(Date.now() - 3_600_000) });
    expect(r.videos).toBe(0);
    expect(await count("select count(*) as n from videos")).toBe(3);
  });
});
