import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadVersions } from "@/server/db/video-page";
import { ensureChannel } from "../support/channel-fixture";
import { filmAtPlanGate } from "../support/film";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
beforeAll(async () => {
  db = await withTestDb();
});
afterAll(async () => {
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
});

const film = async () => (await filmAtPlanGate(db.pool)).videoId;
const setAlso = (id: string, also: unknown[]) => db.pool.query("update films set also = $2::jsonb where video_id = $1", [id, JSON.stringify(also)]);

describe("language versions on the video page", () => {
  it("says_nothing_for_an_ordinary_film", async () => {
    expect(await loadVersions(db.pool, await film())).toEqual({ of: null, made: [], waiting: [] });
  });

  it("a_main_film_that_asked_for_tamil_waits_for_its_approval", async () => {
    await ensureChannel(db.pool, "UCTAMIL");
    const main = await film();
    await setAlso(main, [{ lang: "ta", channelId: "UCTAMIL" }]);
    const v = await loadVersions(db.pool, main);
    expect(v.made).toEqual([]);
    expect(v.waiting).toEqual([{ lang: "ta", channelTitle: "Fixture" }]);
  });

  it("a_waiting_language_with_no_channel_says_so", async () => {
    const main = await film();
    await setAlso(main, [{ lang: "ta", channelId: null }]);
    expect((await loadVersions(db.pool, main)).waiting).toEqual([{ lang: "ta", channelTitle: null }]);
  });

  it("lists_the_made_version_and_links_back_from_it", async () => {
    await ensureChannel(db.pool, "UCTAMIL");
    const main = await film();
    const sib = await film();
    await setAlso(main, [{ lang: "ta", channelId: "UCTAMIL" }]);
    await db.pool.query("update films set source_video_id = $2 where video_id = $1", [sib, main]);
    await db.pool.query("update videos set language = 'ta', channel_id = 'UCTAMIL' where id = $1", [sib]);
    const v = await loadVersions(db.pool, main);
    expect(v.waiting).toEqual([]);
    expect(v.made).toHaveLength(1);
    expect(v.made[0]).toMatchObject({ id: sib, lang: "ta", channelTitle: "Fixture" });
    const back = await loadVersions(db.pool, sib);
    expect(back.of).toMatchObject({ id: main });
    expect(back.made).toEqual([]);
  });

  it("a_made_version_with_no_channel_has_a_null_channel", async () => {
    const main = await film();
    const sib = await film();
    await db.pool.query("update films set source_video_id = $2 where video_id = $1", [sib, main]);
    await db.pool.query("update videos set language = 'ta' where id = $1", [sib]);
    expect((await loadVersions(db.pool, main)).made[0]).toMatchObject({ id: sib, channelTitle: null });
  });
});
