import { describe, expect, it, vi } from "vitest";
import { UPLOAD_CAPS } from "@/server/core/publish-rules";
import { approveGate, liveGateHash } from "@/server/db/approvals";
import { loadEvidence, saveAndVerifyEvidence } from "@/server/db/evidence";
import { approvePublish } from "@/server/db/publish";
import { requestSeo } from "@/server/db/seo";
import { requestThumbnail } from "@/server/db/thumbnail";
import { savePublishChoice } from "@/server/db/upload-actions";
import { loadUploadDetails, saveUploadDetails } from "@/server/db/upload-details";
import { addContent } from "@/server/db/videos";
import { createFakeUploader } from "@/server/providers/uploader/fake";
import type { UploadQueue } from "@/server/queue/job-queue";
import { handlePublishUpload } from "@/worker/stages/publish-upload";
import { ensureChannel } from "../../support/channel-fixture";
import { BUILD, db, PLAN, root, filmWorldHooks, world, type Size } from "../../support/film-world";

// A film after its video approval, up to one upload: titles, thumbnail (wide films), the facts screen, the publish
// approval. Real: every step's own database code and rules. Stand-ins: the title model, the card drawing, the link check
// and the uploader. Nothing leaves this computer.

filmWorldHooks();

const head = async () => 200;
const uploadQueue = () => ({ enqueueUpload: vi.fn(async (id: string) => `upload.${id}`) }) as unknown as UploadQueue;

/** A film that waits after its video approval, with titles written and upload details and a channel chosen. */
async function approvedFilm(size: Size, plan = PLAN) {
  const w = await world([plan, BUILD], size);
  await w.work();
  await w.decide("script");
  await w.work();
  await w.work();
  await w.decide("video");
  expect(await requestSeo(db.pool, w.queue, w.videoId, w.owner.sessionId)).toMatchObject({ ok: true });
  expect(await w.work()).toBe("seo");
  await ensureChannel(db.pool, "UC-test");
  const details = (await loadUploadDetails(db.pool, w.videoId))!;
  expect(details.draft.title).toBe("Microwave heating: no flame at all");
  expect(await saveUploadDetails(db.pool, w.videoId, { ...details.draft, made_for_kids: false, synthetic_content: false }, w.owner)).toEqual({ ok: true });
  expect(await savePublishChoice(db.pool, w.videoId, { channelId: "UC-test", visibility: "private", publishAt: null }, w.owner)).toMatchObject({ ok: true });
  const publish = async () => approvePublish(db.pool, uploadQueue(), { videoId: w.videoId, seenHash: (await liveGateHash(db.pool, w.videoId, "publish"))?.hash ?? "0".repeat(64), visibility: "private", publishAt: null, channelId: "UC-test", actor: w.owner }, { root });
  const approve = async (gate: "evidence" | "thumbnail") => approveGate(db.pool, { videoId: w.videoId, gate, seenHash: (await liveGateHash(db.pool, w.videoId, gate))!.hash, actor: w.owner });
  const verify = async () => saveAndVerifyEvidence(db.pool, w.videoId, (await loadEvidence(db.pool, w.videoId)).claims, w.owner, head);
  return { ...w, publish, approve, verify };
}

const uploadOnce = async (uploadId: string) => {
  const up = createFakeUploader();
  const run = () => handlePublishUpload(db.pool, { uploader: up, root, caps: { ...UPLOAD_CAPS } }, uploadId);
  expect(await run()).toEqual({ started: true });
  expect(await run()).toEqual({ started: false });
  expect(up.totalCalls()).toBe(1);
  expect((await db.pool.query("select status from uploads where id = $1", [uploadId])).rows[0]).toEqual({ status: "uploaded" });
};

describe("a film, from the video approval to one upload", () => {
  it("a tall film: titles, facts verified, publish approval, one upload", async () => {
    const f = await approvedFilm("1080x1920");
    expect(await f.publish()).toMatchObject({ ok: false, reason: expect.stringMatching(/evidence/i) });
    expect(await f.verify()).toMatchObject({ ok: true, verified: true });
    expect(await f.approve("evidence")).toMatchObject({ ok: true });
    expect(await f.gate()).toBe("publish");
    const res = await f.publish();
    expect(res).toMatchObject({ ok: true });
    if (res.ok) await uploadOnce(res.uploadId);
  }, 600_000);

  it("a wide film also needs its thumbnail approved", async () => {
    const f = await approvedFilm("1920x1080");
    await f.verify();
    await f.approve("evidence");
    expect(await f.publish()).toMatchObject({ ok: false, reason: expect.stringMatching(/thumbnail/i) });
    expect(await requestThumbnail(db.pool, f.queue, f.videoId, { sessionId: f.owner.sessionId })).toMatchObject({ ok: true });
    expect(await f.work()).toBe("thumbnail");
    expect(await f.approve("thumbnail")).toMatchObject({ ok: true });
    const res = await f.publish();
    expect(res).toMatchObject({ ok: true });
    if (res.ok) await uploadOnce(res.uploadId);
  }, 600_000);
});

describe("what a film may not do", () => {
  it("with no facts it cannot be published, the refusal says how to add one, and one added fact is enough", async () => {
    const none = { write: { ...PLAN.write, "film/FACTS.md": "Nothing could be confirmed." } };
    const f = await approvedFilm("1080x1920", none);
    expect(await f.verify()).toMatchObject({ ok: true, verified: false, problems: [expect.stringMatching(/add at least one claim/i)] });
    // signing the empty list off is not enough: the refusal then says what to do
    await f.approve("evidence");
    expect(await f.publish()).toMatchObject({ ok: false, reason: expect.stringMatching(/no facts.*Add claim.*Save and verify/i) });
    const claims = [{ text: "Waves heat water", kind: "computed", method: "my own note" }];
    expect(await saveAndVerifyEvidence(db.pool, f.videoId, claims, f.owner, head)).toMatchObject({ ok: true, verified: true });
    await f.approve("evidence");
    expect(await f.publish()).toMatchObject({ ok: true });
  }, 600_000);

  it("a new film file voids the video approval, and a changed script stops titles", async () => {
    const f = await approvedFilm("1080x1920");
    await f.verify();
    await f.approve("evidence");
    await addContent(db.pool, f.videoId, "video", { filePath: `videos/${f.videoId}/final.mp4`, sha256: "a".repeat(64) });
    expect(await f.publish()).toMatchObject({ ok: false });
    expect(await f.gate()).toBe("video"); // the owner is asked to look at the new film
    await addContent(db.pool, f.videoId, "script", { body: { title: "x", narration: "y" }, sha256: "b".repeat(64) });
    expect(await requestSeo(db.pool, f.queue, f.videoId, f.owner.sessionId)).toMatchObject({ ok: false, message: expect.stringMatching(/script/i) });
    expect((await db.pool.query("select count(*)::int as n from uploads")).rows[0]).toEqual({ n: 0 });
  }, 600_000);
});
