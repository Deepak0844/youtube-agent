import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { sha256Hex } from "@/server/core/content-hash";
import { addContent, createVideoRow } from "@/server/db/videos";
import { db, endQueuePool } from "../fixtures/queue";

test.afterAll(async () => {
  await endQueuePool();
});

const IG = { title: "Blue sky, explained fast", caption: "Air scatters blue light the most.", hashtags: ["#bluesky", "#physics", "#light"] };
const seo = { version: 1, scriptHash: "x", keyword: "blue sky", options: [{ angle: "a", text: "Blue sky", checks: [] }], description: "d", descriptionChecks: [], tags: [], pinnedComment: "", instagram: IG };

async function short(name: string) {
  const v = await createVideoRow(db(), { format: "short", kind: "collage", language: "en", topic: `${name} ${Date.now()}` });
  await addContent(db(), v.id, "titles", { body: seo, sha256: sha256Hex(`t${v.id}`) });
  const bytes = Buffer.from(`mp4-${v.id}`);
  const rel = `videos/${v.id}/final.mp4`;
  mkdirSync(path.join(process.env.E2E_STORAGE_ROOT!, "videos", v.id), { recursive: true });
  writeFileSync(path.join(process.env.E2E_STORAGE_ROOT!, rel), bytes);
  await addContent(db(), v.id, "video", { filePath: rel, sha256: createHash("sha256").update(bytes).digest("hex") });
  return v.id;
}
async function account(username: string, status = "ok") {
  return (
    await db().query(
      "insert into instagram_accounts (ig_user_id, username, way, token_secret_name, token_expires_at, status) values ($1,$2,'facebook','x', now() + interval '1 year', $3) returning id",
      [randomUUID(), username, status],
    )
  ).rows[0].id as string;
}
async function post(videoId: string, accountId: string, state: string, extra: { permalink?: string; reason?: string } = {}) {
  await db().query(
    "insert into instagram_posts (video_id, account_id, due_at, kind, state, file_sha256, caption, permalink, reason) values ($1,$2, now() - interval '1 hour','scheduled',$3,'s','c',$4,$5)",
    [videoId, accountId, state, extra.permalink ?? null, extra.reason ?? null],
  );
}

test.describe.serial("Instagram posting on the Short's page", () => {
  test("no connected account: points to Settings", async ({ page }) => {
    await db().query("update instagram_accounts set status = 'disconnected'");
    const v = await short("No account");
    await page.goto(`/videos/${v}?tab=instagram`);
    await expect(page.getByTestId("instagram-connect")).toContainText("connect an Instagram account in Settings");
  });

  test("Post now asks first, saying it is public, then queues", async ({ page }) => {
    const name = `sky${Date.now() % 100000}`;
    await account(name);
    const v = await short("Post now");
    await page.goto(`/videos/${v}?tab=instagram`);
    const panel = page.getByTestId("instagram-post-panel");
    await panel.getByLabel("Account").selectOption({ label: `@${name}` });
    await panel.getByRole("button", { name: "Post now" }).click();
    await expect(panel.getByTestId("instagram-confirm")).toContainText(`This posts publicly to @${name}. It cannot be made private.`);
    await panel.getByRole("button", { name: "Yes, post now" }).click();
    await expect(panel.getByRole("status").first()).toContainText("Posting now");
    await expect(panel.getByTestId("instagram-post").first()).toHaveAttribute("data-state", "scheduled");
  });

  test("a past schedule is refused in plain words", async ({ page }) => {
    await account(`past${Date.now() % 100000}`);
    const v = await short("Past");
    await page.goto(`/videos/${v}?tab=instagram`);
    const panel = page.getByTestId("instagram-post-panel");
    await page.waitForLoadState("networkidle");
    await panel.getByLabel("Or schedule (IST)").fill("2020-01-01T10:00");
    await panel.getByRole("button", { name: "Schedule" }).click();
    await panel.getByRole("button", { name: "Yes, schedule" }).click();
    await expect(panel.getByRole("alert")).toContainText("That time is already past");
  });

  test("each post shows its state: missed offers choices, posted links, unclear warns", async ({ page }) => {
    const a = await account(`states${Date.now() % 100000}`);
    const v = await short("States");
    await post(v, a, "missed", { reason: "The app was not running at the scheduled time. Post now or pick a new time." });
    const v2 = await short("States 2");
    await post(v2, a, "posted", { permalink: "https://www.instagram.com/reel/abc/" });
    await post(v2, a, "check_instagram", { reason: "Could not confirm the post. Check @x on Instagram before posting again." });

    await page.goto(`/videos/${v}?tab=instagram`);
    const missed = page.locator('[data-testid="instagram-post"][data-state="missed"]');
    await expect(missed).toContainText("Missed");
    await expect(missed.getByRole("button", { name: "Post now" })).toBeVisible();
    await expect(missed.getByLabel("Pick a new time (IST)")).toBeVisible();

    await page.goto(`/videos/${v2}?tab=instagram`);
    await expect(page.locator('[data-testid="instagram-post"][data-state="posted"]').getByRole("link", { name: "Open the Reel" })).toHaveAttribute("href", "https://www.instagram.com/reel/abc/");
    const unclear = page.locator('[data-testid="instagram-post"][data-state="check_instagram"]');
    await expect(unclear).toContainText("Check Instagram");
    await expect(unclear.getByRole("button")).toHaveCount(0);
  });
});
