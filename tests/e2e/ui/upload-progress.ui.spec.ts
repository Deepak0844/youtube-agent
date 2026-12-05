import { expect, test, type Page } from "@playwright/test";
import { uuidv7 } from "@/server/core/ids";
import { makeKeyring } from "@/server/core/vault-crypto";
import { STUDIO_FIRST_PREFIX } from "@/server/db/uploads";
import { putSecret } from "@/server/db/vault";
import { createVideoRow } from "@/server/db/videos";
import { ensureChannel } from "../../support/channel-fixture";
import { db, endQueuePool } from "../fixtures/queue";

// The Uploads list on /queue at 1440 and 390 wide: live percentage, the "trying again" line after a drop, and the Continue
// upload button on an unclear upload whose YouTube session is still saved. Rows are written straight into the database
// (there is no worker in the e2e run); each test seeds its own video with a unique topic.
test.afterAll(async () => {
  await endQueuePool();
});

const stamp = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function seedUpload(topic: string, set: string): Promise<string> {
  const v = await createVideoRow(db(), { format: "short", kind: "collage", language: "en", topic, channelId: "UC-e2e" });
  await ensureChannel(db(), "UC-e2e");
  const id = uuidv7();
  await db().query(
    "insert into uploads (id, video_id, status, approval_hash, file_sha, channel_id, bytes_total) values ($1, $2, 'publish_approved', 'appr', 'sha', 'UC-e2e', 1000000)",
    [id, v.id],
  );
  await db().query(`update uploads set ${set} where id = $1`, [id]);
  return id;
}

const row = (page: Page, topic: string) => page.getByTestId("upload-row").filter({ hasText: topic });
const noPageScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test("an upload in progress shows its percentage, speed and time left", async ({ page }) => {
  const topic = `uploading ${stamp()}`;
  await seedUpload(topic, `status = 'uploading', attempt = 1, started_at = clock_timestamp(), last_progress_at = clock_timestamp(),
    bytes_sent = 420000, speed_from_bytes = 0, speed_from_at = clock_timestamp() - interval '100 seconds'`);
  await page.goto("/queue");
  await expect(row(page, topic).getByTestId("upload-progress")).toHaveText(/^Uploading · 42% · \d+ KB\/s · about \d+ min left$/);
  await noPageScroll(page);
});

test("an upload waiting after a drop says it is trying again", async ({ page }) => {
  const topic = `waiting ${stamp()}`;
  await seedUpload(topic, `status = 'uploading', attempt = 1, started_at = clock_timestamp(), last_progress_at = clock_timestamp(),
    bytes_sent = 420000, retry_until = clock_timestamp() + interval '25 minutes 30 seconds'`);
  await page.goto("/queue");
  await expect(row(page, topic).getByTestId("upload-progress")).toHaveText(/^Internet trouble - trying again \(2[56] min left\) · 42% kept$/);
});

test("an unclear upload with its session saved offers Continue upload", async ({ page }) => {
  const topic = `unclear ${stamp()}`;
  const id = await seedUpload(topic, `status = 'upload_failed', attempt = 1, started_at = clock_timestamp() - interval '20 minutes',
    finished_at = clock_timestamp() - interval '10 minutes', bytes_sent = 420000, failure_reason = '${STUDIO_FIRST_PREFIX}network'`);
  // A real encrypted secret: an unreadable one would turn on the "Vault not ready" banner for the settings specs.
  await putSecret(db(), makeKeyring(process.env.E2E_VAULT_MASTER_KEY!), `youtube.upload.${id}.session`, "https://example.test/session");
  await page.goto("/queue");
  const r = row(page, topic);
  await expect(r).toContainText("About 42% was sent.");
  await expect(r.getByRole("button", { name: `Continue upload: ${topic}` })).toBeVisible();
  await expect(r.getByRole("button", { name: `Check on YouTube: ${topic}` })).toBeVisible();
  await noPageScroll(page);
});

test("an unclear upload without a saved session offers no Continue", async ({ page }) => {
  const topic = `gone ${stamp()}`;
  await seedUpload(topic, `status = 'upload_failed', attempt = 1, started_at = clock_timestamp() - interval '20 minutes',
    finished_at = clock_timestamp() - interval '10 minutes', bytes_sent = 420000, failure_reason = '${STUDIO_FIRST_PREFIX}network'`);
  await page.goto("/queue");
  const r = row(page, topic);
  await expect(r.getByRole("button", { name: `Check on YouTube: ${topic}` })).toBeVisible();
  await expect(r.getByRole("button", { name: /Continue upload/ })).toHaveCount(0);
});
