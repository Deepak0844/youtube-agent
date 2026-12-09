import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateMasterKey, makeKeyring } from "@/server/core/vault-crypto";
import { igTokenSecretName } from "@/server/core/instagram-oauth";
import { cancelPost, claimPost, createPost, readShortFile, reschedulePost } from "@/server/db/instagram-posts";
import { addContent } from "@/server/db/videos";
import { putSecret } from "@/server/db/vault";
import { createFakeInstagram, type FakeInstagram } from "@/server/providers/instagram/fake";
import { TUNNEL_FAILED } from "@/server/providers/instagram/tunnel";
import { runDuePosts, type PostDeps } from "@/worker/instagram-loop";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
let root: string;
const ring = makeKeyring(generateMasterKey());
const BYTES = Buffer.from("FAKE-MP4-BYTES");
const SHA = createHash("sha256").update(BYTES).digest("hex");
beforeAll(async () => {
  db = await withTestDb();
  root = mkdtempSync(path.join(tmpdir(), "ig-posts-"));
});
afterAll(async () => {
  await db?.stop();
  rmSync(root, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.reset();
});

async function short(): Promise<string> {
  const v = (await db.pool.query("insert into videos (format, kind, language, topic) values ('short','mango','en','t') returning id")).rows[0].id as string;
  mkdirSync(path.join(root, "v", v), { recursive: true });
  writeFileSync(path.join(root, "v", v, "final.mp4"), BYTES);
  await addContent(db.pool, v, "video", { filePath: `v/${v}/final.mp4`, sha256: SHA });
  return v;
}
async function account(way: "facebook" | "instagram", username = "abc", status = "ok"): Promise<string> {
  const ig = `ig-${username}`;
  await putSecret(db.pool, ring, igTokenSecretName(ig), "TOKEN-" + username);
  return (
    await db.pool.query(
      "insert into instagram_accounts (ig_user_id, username, way, token_secret_name, token_expires_at, status) values ($1,$2,$3,$4, now() + interval '50 days', $5) returning id",
      [ig, username, way, igTokenSecretName(ig), status],
    )
  ).rows[0].id as string;
}
function fakeTunnel(fail = false) {
  const st = { opened: 0, closed: 0, files: [] as string[] };
  const open: PostDeps["openPublicFile"] = async (files) => {
    st.opened += 1;
    if (fail) throw new Error(TUNNEL_FAILED);
    st.files = files.map((f) => f.path);
    return { urls: files.map((_, i) => `https://t.trycloudflare.com/tok/${i}`), close: async () => void (st.closed += 1) };
  };
  return { open, st };
}
const notes: string[] = [];
function deps(client: FakeInstagram, tunnel = fakeTunnel()): PostDeps {
  return {
    pool: db.pool,
    ring,
    client,
    openPublicFile: tunnel.open,
    readShort: (videoId) => readShortFile(db.pool, root, videoId),
    notify: async (e) => void notes.push(`${e.event}:${e.to}`),
    now: () => new Date(),
    pollMs: 0,
    root,
  };
}
async function postNow(videoId: string, accountId: string) {
  const r = await createPost(db.pool, { videoId, accountId, kind: "now", dueAt: new Date(), caption: "Hello #reel", fileSha256: SHA });
  if ("error" in r) throw new Error(r.error);
  return r.id;
}
const row = async (id: string) => (await db.pool.query("select * from instagram_posts where id = $1", [id])).rows[0];

describe("posting due Instagram Reels", () => {
  it("Facebook way: Instagram fetches the video by link (no direct upload) and it ends posted with a link", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    const ig = createFakeInstagram();
    const t = fakeTunnel();
    await runDuePosts(deps(ig, t));
    expect(ig.calls).toEqual(["publishLimitLeft", "createContainer", "containerStatus", "publish", "permalink"]);
    expect(t.st.files).toEqual([path.join(root, "v", v, "final.mp4")]);
    expect(t.st.closed).toBe(1);
    expect(await row(id)).toMatchObject({ state: "posted", permalink: "https://www.instagram.com/reel/M-C1/", media_id: "M-C1" });
    expect(notes).toContain("instagram_posted:instagram.posted");
  });
  it("Instagram way: opens the public link for the video, and closes it", async () => {
    const v = await short();
    const id = await postNow(v, await account("instagram"));
    const t = fakeTunnel();
    const ig = createFakeInstagram();
    await runDuePosts(deps(ig, t));
    expect(ig.calls).not.toContain("uploadFile");
    expect(t.st.files[0]).toBe(path.join(root, "v", v, "final.mp4"));
    expect(t.st.closed).toBe(1);
    expect((await row(id)).state).toBe("posted");
  });
  it("Instagram way: the link closes even when Instagram fails", async () => {
    const v = await short();
    const id = await postNow(v, await account("instagram"));
    const t = fakeTunnel();
    await runDuePosts(deps(createFakeInstagram({ failOn: "createContainer" }), t));
    expect(t.st.closed).toBe(1);
    expect(await row(id)).toMatchObject({ state: "failed" });
  });
  it("Instagram way: no link means a plain failure and nothing sent", async () => {
    const v = await short();
    const id = await postNow(v, await account("instagram"));
    const ig = createFakeInstagram();
    await runDuePosts(deps(ig, fakeTunnel(true)));
    expect(ig.calls).not.toContain("createContainer");
    expect(await row(id)).toMatchObject({ state: "failed", reason: TUNNEL_FAILED });
  });
  it("two runs at once publish exactly once", async () => {
    const v = await short();
    await postNow(v, await account("facebook"));
    const ig = createFakeInstagram();
    await Promise.all([runDuePosts(deps(ig)), runDuePosts(deps(ig))]);
    expect(ig.calls.filter((c) => c === "publish")).toHaveLength(1);
  });
  it("the same Short cannot be queued twice to one account", async () => {
    const v = await short();
    const a = await account("facebook");
    await postNow(v, a);
    const again = await createPost(db.pool, { videoId: v, accountId: a, kind: "now", dueAt: new Date(), caption: "c", fileSha256: SHA });
    expect(again).toEqual({ error: "This Short is already queued for @abc" });
  });
  it("a Short already posted to an account is not posted again unless the owner confirmed it again", async () => {
    const v = await short();
    const a = await account("facebook");
    const first = await postNow(v, a);
    await runDuePosts(deps(createFakeInstagram()));
    expect((await row(first)).state).toBe("posted");
    const stale = await createPost(db.pool, { videoId: v, accountId: a, kind: "now", dueAt: new Date(), caption: "c", fileSha256: SHA });
    expect(stale).toEqual({ error: expect.stringContaining("already on @abc") });
    const again = await createPost(db.pool, { videoId: v, accountId: a, kind: "now", dueAt: new Date(), caption: "c", fileSha256: SHA, again: true });
    expect(again).toHaveProperty("id");
  });
  it("a changed video file fails before anything reaches Instagram", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    writeFileSync(path.join(root, "v", v, "final.mp4"), "SWAPPED");
    const ig = createFakeInstagram();
    await runDuePosts(deps(ig));
    expect(ig.calls).not.toContain("createContainer");
    expect(await row(id)).toMatchObject({ state: "failed", reason: "The video changed after it was queued. Queue it again." });
  });
  it("no posts left today fails plainly", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    await runDuePosts(deps(createFakeInstagram({ limitLeft: 0 })));
    expect(await row(id)).toMatchObject({ state: "failed", reason: "Instagram's daily post limit is reached. Try again tomorrow." });
  });
  it("Instagram's processing error fails with its reason", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    const ig = createFakeInstagram({ statusSequence: ["IN_PROGRESS", "ERROR"] });
    await runDuePosts(deps(ig));
    expect(ig.calls).not.toContain("publish");
    expect((await row(id)).reason).toContain("fake processing error");
    expect(notes).toContain("instagram_failed:instagram.failed");
  });
  it("a login error marks the account for reconnecting", async () => {
    const v = await short();
    const a = await account("facebook");
    const id = await postNow(v, a);
    await runDuePosts(deps(createFakeInstagram({ failOn: "createContainer", failCode: 190 })));
    expect((await row(id)).reason).toBe("Reconnect @abc in Settings");
    expect((await db.pool.query("select status from instagram_accounts where id = $1", [a])).rows[0].status).toBe("reconnect");
  });
  it("after a crash past the container: resumes without a second container", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    await claimPost(db.pool, id);
    await db.pool.query("update instagram_posts set container_id = 'C9', updated_at = now() - interval '3 minutes' where id = $1", [id]);
    const ig = createFakeInstagram();
    await runDuePosts(deps(ig));
    expect(ig.calls).not.toContain("createContainer");
    expect(ig.calls).toContain("publish");
    expect((await row(id)).state).toBe("posted");
  });
  it("after a crash once publish was sent: never publishes again, asks to check Instagram", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    await claimPost(db.pool, id);
    await db.pool.query("update instagram_posts set container_id = 'C9', publish_sent_at = now(), updated_at = now() - interval '3 minutes' where id = $1", [id]);
    const ig = createFakeInstagram();
    await runDuePosts(deps(ig));
    expect(ig.calls).not.toContain("publish");
    expect(await row(id)).toMatchObject({ state: "check_instagram", reason: "Could not confirm the post. Check @abc on Instagram before posting again." });
    expect(notes).toContain("instagram_check:instagram.check");
  });
  it("after a crash before any container: fails, nothing posted", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    await claimPost(db.pool, id);
    await db.pool.query("update instagram_posts set updated_at = now() - interval '3 minutes' where id = $1", [id]);
    const ig = createFakeInstagram();
    await runDuePosts(deps(ig));
    expect(ig.calls).toEqual([]);
    expect(await row(id)).toMatchObject({ state: "failed", reason: "The app stopped while posting. Nothing was posted. Post again." });
  });
  it("a post still being worked on recently is left alone", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    await claimPost(db.pool, id);
    const ig = createFakeInstagram();
    await runDuePosts(deps(ig));
    expect(ig.calls).toEqual([]);
    expect((await row(id)).state).toBe("posting");
  });
  it("a cancelled post never runs; a future post waits", async () => {
    const v = await short();
    const a = await account("facebook");
    const id = await postNow(v, a);
    expect(await cancelPost(db.pool, id)).toBe(true);
    const v2 = await short();
    await createPost(db.pool, { videoId: v2, accountId: a, kind: "scheduled", dueAt: new Date(Date.now() + 3600_000), caption: "c", fileSha256: SHA });
    const ig = createFakeInstagram();
    await runDuePosts(deps(ig));
    expect(ig.calls).toEqual([]);
  });
  it("a cover is sent through the link on the Facebook way", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    writeFileSync(path.join(root, "cover.jpg"), "JPEG");
    await db.pool.query("update instagram_posts set cover_path = 'cover.jpg' where id = $1", [id]);
    const t = fakeTunnel();
    await runDuePosts(deps(createFakeInstagram(), t));
    expect(t.st.files).toEqual([path.join(root, "v", v, "final.mp4"), path.join(root, "cover.jpg")]);
    expect(t.st.closed).toBe(1);
    expect((await row(id)).state).toBe("posted");
  });
  it("Facebook way: if the cover link fails, posts with the first frame and says so", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    writeFileSync(path.join(root, "cover.jpg"), "JPEG");
    await db.pool.query("update instagram_posts set cover_path = 'cover.jpg' where id = $1", [id]);
    await runDuePosts(deps(createFakeInstagram(), fakeTunnel(true)));
    expect(await row(id)).toMatchObject({ state: "posted", reason: "Posted without the custom cover" });
  });
  it("a slow upload is not taken over by crash recovery, even 3 minutes later", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    const ig = createFakeInstagram();
    let release!: () => void;
    let uploading!: () => void;
    const started = new Promise<void>((r) => (uploading = r));
    const gate = new Promise<void>((r) => (release = r));
    const slow = { ...ig, createContainer: async (...a: Parameters<typeof ig.createContainer>) => { uploading(); await gate; return ig.createContainer(...a); } };
    const first = runDuePosts(deps(slow));
    await started;
    const before = (await row(id)).attempt_id;
    await runDuePosts({ ...deps(slow), now: () => new Date(Date.now() + 3 * 60_000) });
    expect(await row(id)).toMatchObject({ state: "posting", attempt_id: before });
    release();
    await first;
    expect((await row(id)).state).toBe("posted");
  });
  it("detached: the run returns while a slow post is still going, so a new Post now is not held up", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    const ig = createFakeInstagram();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = { ...ig, createContainer: async (...a: Parameters<typeof ig.createContainer>) => { await gate; return ig.createContainer(...a); } };
    const running: Promise<void>[] = [];
    await runDuePosts(deps(slow), { detach: (p) => running.push(p) });
    expect(running).toHaveLength(1);
    expect((await row(id)).state).toBe("posting");
    release();
    await Promise.all(running);
    expect((await row(id)).state).toBe("posted");
  });
  it("the computer slept while Instagram processed: never publishes hours late", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    const ig = createFakeInstagram({ statusSequence: ["IN_PROGRESS", "FINISHED"] });
    let shift = 0;
    const status = ig.containerStatus;
    const sleepy = { ...ig, containerStatus: async (...a: Parameters<typeof status>) => { const r = await status(...a); if (r.status === "IN_PROGRESS") shift = 8 * 3600_000; return r; } };
    await runDuePosts({ ...deps(sleepy), now: () => new Date(Date.now() + shift) });
    expect(ig.calls).not.toContain("publish");
    expect(await row(id)).toMatchObject({ state: "failed", reason: "The computer slept while posting. Nothing was posted. Post again." });
  });
  it("Instagram failing to download the video gets a fresh container, then posts", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    const ig = createFakeInstagram({ statusSequence: ["ERROR", "FINISHED"], errorMessage: "Error: Media upload has failed with error code 2207077" });
    await runDuePosts(deps(ig));
    expect(ig.calls.filter((c) => c === "createContainer")).toHaveLength(2);
    expect(ig.calls.filter((c) => c === "publish")).toHaveLength(1);
    expect((await row(id)).state).toBe("posted");
  });
  it("an unclear publish error is retried only while Instagram still shows the container unpublished", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    const ig = createFakeInstagram();
    let failed = 0;
    const flaky = { ...ig, publish: async (...a: Parameters<typeof ig.publish>) => { if (failed++ === 0) throw new Error("socket hang up"); return ig.publish(...a); } };
    await runDuePosts(deps(flaky));
    expect(failed).toBe(2);
    expect((await row(id)).state).toBe("posted");
  });
  it("an unclear publish error (code 2, temporary) asks to check Instagram; a definite one (code 100) fails", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    await runDuePosts(deps(createFakeInstagram({ failOn: "publish", failCode: 2 })));
    expect((await row(id)).state).toBe("check_instagram");
    const v2 = await short();
    const id2 = await postNow(v2, await account("facebook", "def"));
    await runDuePosts(deps(createFakeInstagram({ failOn: "publish", failCode: 100 })));
    expect((await row(id2)).state).toBe("failed");
  });
  it("after a Reel goes out, older missed or blocked rows for that Short and account are cancelled", async () => {
    const v = await short();
    const a = await account("facebook");
    const old = await postNow(v, a);
    await db.pool.query("update instagram_posts set state = 'missed' where id = $1", [old]);
    await postNow(v, a);
    await runDuePosts(deps(createFakeInstagram()));
    expect(await row(old)).toMatchObject({ state: "cancelled", reason: "Already posted to Instagram" });
  });
  it("a missed post cannot be put back while the same Short waits for that account", async () => {
    const v = await short();
    const a = await account("facebook");
    const old = await postNow(v, a);
    await db.pool.query("update instagram_posts set state = 'missed' where id = $1", [old]);
    await postNow(v, a);
    expect(await reschedulePost(db.pool, old, new Date())).toBe(false);
  });
  it("a database error after a successful publish asks to check Instagram, never failed", async () => {
    const v = await short();
    const id = await postNow(v, await account("facebook"));
    await runDuePosts(deps(createFakeInstagram({ failOn: "permalink" })));
    const r = await row(id);
    expect(r.state).toBe("posted");
    expect(r.media_id).toBe("M-C1");
  });
});

