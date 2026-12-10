import { expect, test, type Page } from "@playwright/test";
import { db, endQueuePool, costPlan, script } from "../fixtures/queue";
import { sha256Hex } from "@/server/core/content-hash";
import { addContent, createVideoRow } from "@/server/db/videos";

test.afterAll(async () => {
  await endQueuePool();
});
const noPageScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test("a new video: old ?tab= addresses open their step and each empty part says so", async ({ page }) => {
  const v = await createVideoRow(db(), { format: "short", kind: "mango", language: "en", topic: `Empty tabs ${Date.now()}` });
  await page.goto(`/videos/${v.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Empty tabs");
  await expect(page.getByTestId("tab-panel")).toHaveAttribute("data-tab", "script");
  await expect(page.getByTestId("empty")).toContainText("No script yet");
  for (const [old, group, text] of [["beats", "script", "No script yet"], ["evidence", "video", "No evidence yet"], ["titles", "publish", "No titles yet"], ["instagram", "publish", "No Instagram text yet"], ["cost", "history", "No cost plan yet"], ["qa", "video", "No quality check yet"], ["audit", "history", "Nothing in the audit log"], ["log", "history", "Nothing logged yet"]] as const) {
    await page.goto(`/videos/${v.id}?tab=${old}`);
    await expect(page.getByTestId("tab-panel")).toHaveAttribute("data-tab", group);
    await expect(page.getByTestId("tab-panel")).toContainText(text);
    await noPageScroll(page);
  }
  await expect(page.getByTestId("stage-strip").locator("li")).toHaveCount(3); // draft, render, check
  await page.goto(`/videos/${v.id}?tab=bogus`);
  await expect(page.getByTestId("tab-panel")).toHaveAttribute("data-tab", "script");
  await noPageScroll(page);
});

test("the steps are Script, Pictures, Video, Publish; each opens by click and History is a button", async ({ page }) => {
  const v = await createVideoRow(db(), { format: "short", kind: "mango", language: "en", topic: `Steps ${Date.now()}` });
  await addContent(db(), v.id, "video", { filePath: `videos/${v.id}/final.mp4`, sha256: sha256Hex(`v${v.id}`) });
  await page.goto(`/videos/${v.id}`);
  const bar = page.getByTestId("step-bar");
  await expect(bar.locator("li")).toHaveText([/Script/, /Pictures/, /Video/, /Publish/]);
  await expect(bar.getByRole("link", { name: /Publish/ })).toHaveAttribute("href", `/videos/${v.id}?tab=publish`);
  await bar.getByRole("link", { name: /Publish/ }).click();
  await expect(page.getByTestId("tab-panel")).toHaveAttribute("data-tab", "publish");
  await expect(bar.getByRole("link", { name: /Publish/ })).toHaveAttribute("aria-current", "step");
  await expect(page.getByTestId("publish-youtube")).toBeVisible();
  await expect(page.getByTestId("instagram")).toBeVisible();
  await page.evaluate(() => ((window as unknown as { __sameDoc?: string }).__sameDoc = "ok"));
  await page.getByRole("tab", { name: /Instagram/ }).click();
  await expect(page.getByTestId("instagram")).toContainText("Post to Instagram");
  expect(await page.evaluate(() => (window as unknown as { __sameDoc?: string }).__sameDoc)).toBe("ok");
  await bar.getByRole("link", { name: /Video/ }).click();
  await expect(page.getByTestId("qa-box")).toBeVisible();
  await expect(page.getByTestId("evidence-box")).toBeVisible();
  await page.getByTestId("history-link").click();
  await expect(page.getByTestId("tab-panel")).toHaveAttribute("data-tab", "history");
  await expect(bar.locator("[aria-current=step]")).toHaveCount(0);
  await noPageScroll(page);
});

const seoBody = (instagram?: object) => ({
  version: 1, scriptHash: "x", keyword: "blue sky", options: [{ angle: "clear", text: "Blue sky explained", checks: [] }],
  description: "Only on YouTube: why the sky is blue.", descriptionChecks: [], tags: ["blue sky"], pinnedComment: "What colour next?",
  ...(instagram && { instagram }),
});
const IG = { title: "Blue sky, explained fast", caption: "Only on Instagram: air scatters blue light the most.", hashtags: ["#bluesky", "#physics", "#light"], altText: "Sunlight scattering into a blue sky" };

test("a Short keeps its YouTube and Instagram text in separate columns", async ({ page }) => {
  const v = await createVideoRow(db(), { format: "short", kind: "mango", language: "en", topic: `Reel ${Date.now()}` });
  await addContent(db(), v.id, "titles", { body: seoBody(IG), sha256: sha256Hex(`t${v.id}`) });
  await addContent(db(), v.id, "video", { filePath: `videos/${v.id}/final.mp4`, sha256: sha256Hex(`v${v.id}`) });
  await page.goto(`/videos/${v.id}?tab=instagram`);
  const panel = page.getByTestId("instagram");
  await expect(panel.getByTestId("instagram-title")).toContainText(IG.title);
  await expect(panel.getByTestId("instagram-caption")).toContainText("#bluesky #physics #light");
  await expect(panel.getByTestId("instagram-alt")).toContainText(IG.altText);
  await expect(panel.getByRole("button", { name: "Copy Instagram title" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Copy Instagram caption" })).toHaveText("Copy all");
  await expect(panel.getByRole("link", { name: "Download video" })).toHaveAttribute("download", `reel-${v.id}.mp4`);
  await expect(panel).toContainText("Or post it yourself: download the video and copy the text.");
  await expect(panel).toContainText("This writes both the YouTube and Instagram text.");
  await expect(panel).not.toContainText("Only on YouTube");
  await noPageScroll(page);
  await page.getByRole("tab", { name: /YouTube/ }).click();
  const youtube = page.getByTestId("youtube-text");
  await expect(youtube).toContainText("Only on YouTube");
  await expect(youtube).not.toContainText("Only on Instagram");
});

test("the owner can edit the Instagram text", async ({ page }) => {
  const v = await createVideoRow(db(), { format: "short", kind: "mango", language: "en", topic: `Edit reel ${Date.now()}` });
  await addContent(db(), v.id, "titles", { body: seoBody(IG), sha256: sha256Hex(`t${v.id}`) });
  await page.goto(`/videos/${v.id}?tab=instagram`);
  const panel = page.getByTestId("instagram");
  await panel.getByText("Edit text").click();
  await panel.getByRole("textbox", { name: "Title" }).fill("My own title");
  await panel.getByRole("button", { name: "Save text" }).click();
  await expect(panel.getByTestId("instagram-title")).toContainText("My own title");
  await noPageScroll(page);
});

test("a Short with old titles and no video says so in the Instagram column", async ({ page }) => {
  const v = await createVideoRow(db(), { format: "short", kind: "mango", language: "en", topic: `Old titles ${Date.now()}` });
  await addContent(db(), v.id, "titles", { body: seoBody(), sha256: sha256Hex(`t${v.id}`) });
  await page.goto(`/videos/${v.id}?tab=instagram`);
  await expect(page.getByTestId("tab-panel")).toContainText("No Instagram text yet");
  await expect(page.getByTestId("tab-panel")).toContainText("No video yet");
  await page.goto(`/videos/${v.id}?tab=titles`);
  await expect(page.getByTestId("tab-panel")).toContainText("Only on YouTube");
});

test("a long video has no Instagram column", async ({ page }) => {
  const v = await createVideoRow(db(), { format: "long", kind: "mango", language: "en", topic: `Long ${Date.now()}` });
  try {
    await page.goto(`/videos/${v.id}?tab=instagram`);
    await expect(page.getByTestId("tab-panel")).toHaveAttribute("data-tab", "publish");
    await expect(page.getByTestId("youtube-text")).toBeVisible();
    await expect(page.getByTestId("instagram")).toHaveCount(0);
  } finally {
    // the database is shared across specs, and library-new expects that no long video exists
    await db().query("delete from videos where id = $1", [v.id]);
  }
});

test("a seeded video shows its script, beats and cost", async ({ page }) => {
  const topic = `Seeded ${Date.now()}`;
  const v = await createVideoRow(db(), { format: "short", kind: "mango", language: "en", topic });
  await addContent(db(), v.id, "script", { body: script(topic), sha256: sha256Hex(`s${v.id}`) });
  await addContent(db(), v.id, "beats", { body: { beats: [{ id: "hook", text: "hook" }, { id: "why", text: "why" }] }, sha256: sha256Hex(`b${v.id}`) });
  await addContent(db(), v.id, "cost_plan", { body: costPlan, sha256: sha256Hex(`c${v.id}`) });
  await page.goto(`/videos/${v.id}`);
  await expect(page.getByTestId("script-text")).toContainText("air scatters blue light");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Beats" }).click();
  await expect(page.getByTestId("beat-list").locator("li")).toHaveCount(2);
  await page.goto(`/videos/${v.id}?tab=cost`);
  await expect(page.getByTestId("tab-panel")).toContainText("$2.5");
  await noPageScroll(page);
});
