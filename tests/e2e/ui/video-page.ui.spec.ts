import { expect, test, type Page } from "@playwright/test";
import { db, endQueuePool, costPlan, script } from "../fixtures/queue";
import { sha256Hex } from "@/server/core/content-hash";
import { addContent, createVideoRow } from "@/server/db/videos";

test.afterAll(async () => {
  await endQueuePool();
});
const noPageScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test("a new video: tabs switch by ?tab= and each empty tab says so", async ({ page }) => {
  const v = await createVideoRow(db(), { format: "short", kind: "collage", language: "en", topic: `Empty tabs ${Date.now()}` });
  await page.goto(`/videos/${v.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Empty tabs");
  await expect(page.getByTestId("stage-strip").locator("li")).toHaveCount(7);
  await expect(page.getByTestId("tab-panel")).toHaveAttribute("data-tab", "script");
  await expect(page.getByTestId("empty")).toContainText("No script yet");
  for (const [tab, text] of [["beats", "No beats yet"], ["evidence", "No evidence yet"], ["titles", "No titles yet"], ["instagram", "No Instagram text yet"], ["cost", "No cost plan yet"], ["qa", "No quality check yet"], ["audit", "Nothing in the audit log"], ["log", "Nothing logged yet"]] as const) {
    await page.goto(`/videos/${v.id}?tab=${tab}`);
    await expect(page.getByTestId("tab-panel")).toHaveAttribute("data-tab", tab);
    await expect(page.getByTestId("tab-panel")).toContainText(text);
  }
  await page.goto(`/videos/${v.id}?tab=bogus`);
  await expect(page.getByTestId("tab-panel")).toHaveAttribute("data-tab", "script");
  await noPageScroll(page);
});

const seoBody = (instagram?: object) => ({
  version: 1, scriptHash: "x", keyword: "blue sky", options: [{ angle: "clear", text: "Blue sky explained", checks: [] }],
  description: "Only on YouTube: why the sky is blue.", descriptionChecks: [], tags: ["blue sky"], pinnedComment: "What colour next?",
  ...(instagram && { instagram }),
});
const IG = { title: "Blue sky, explained fast", caption: "Only on Instagram: air scatters blue light the most.", hashtags: ["#bluesky", "#physics", "#light"] };

test("a Short keeps its YouTube and Instagram text in separate tabs", async ({ page }) => {
  const v = await createVideoRow(db(), { format: "short", kind: "collage", language: "en", topic: `Reel ${Date.now()}` });
  await addContent(db(), v.id, "titles", { body: seoBody(IG), sha256: sha256Hex(`t${v.id}`) });
  await addContent(db(), v.id, "video", { filePath: `videos/${v.id}/final.mp4`, sha256: sha256Hex(`v${v.id}`) });
  await page.goto(`/videos/${v.id}?tab=instagram`);
  const panel = page.getByTestId("tab-panel");
  await expect(panel.getByTestId("instagram-title")).toContainText(IG.title);
  await expect(panel.getByTestId("instagram-caption")).toContainText("#bluesky #physics #light");
  await expect(panel.getByRole("button", { name: "Copy Instagram title" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Copy Instagram caption" })).toHaveText("Copy all");
  await expect(panel.getByRole("link", { name: "Download video" })).toHaveAttribute("download", `reel-${v.id}.mp4`);
  await expect(panel).toContainText("You upload this to Instagram yourself.");
  await expect(panel).toContainText("This writes both the YouTube and Instagram text.");
  await expect(panel).not.toContainText("Only on YouTube");
  await noPageScroll(page);
  await page.getByRole("navigation", { name: "Video sections" }).getByRole("link", { name: "YouTube" }).click();
  await expect(panel).toContainText("Only on YouTube");
  await expect(panel).not.toContainText("Only on Instagram");
});

test("a Short with old titles and no video says so in the Instagram tab", async ({ page }) => {
  const v = await createVideoRow(db(), { format: "short", kind: "collage", language: "en", topic: `Old titles ${Date.now()}` });
  await addContent(db(), v.id, "titles", { body: seoBody(), sha256: sha256Hex(`t${v.id}`) });
  await page.goto(`/videos/${v.id}?tab=instagram`);
  await expect(page.getByTestId("tab-panel")).toContainText("No Instagram text yet");
  await expect(page.getByTestId("tab-panel")).toContainText("No video yet");
  await page.goto(`/videos/${v.id}?tab=titles`);
  await expect(page.getByTestId("tab-panel")).toContainText("Only on YouTube");
});

test("a long video has no Instagram tab", async ({ page }) => {
  const v = await createVideoRow(db(), { format: "long", kind: "collage", language: "en", topic: `Long ${Date.now()}` });
  try {
    await page.goto(`/videos/${v.id}?tab=instagram`);
    await expect(page.getByTestId("tab-panel")).toHaveAttribute("data-tab", "script");
    await expect(page.getByRole("navigation", { name: "Video sections" }).getByRole("link", { name: "Instagram" })).toHaveCount(0);
  } finally {
    // the database is shared across specs, and library-new expects that no long video exists
    await db().query("delete from videos where id = $1", [v.id]);
  }
});

test("a seeded video shows its script, beats and cost", async ({ page }) => {
  const topic = `Seeded ${Date.now()}`;
  const v = await createVideoRow(db(), { format: "short", kind: "collage", language: "en", topic });
  await addContent(db(), v.id, "script", { body: script(topic), sha256: sha256Hex(`s${v.id}`) });
  await addContent(db(), v.id, "beats", { body: { beats: [{ id: "hook", text: "hook" }, { id: "why", text: "why" }] }, sha256: sha256Hex(`b${v.id}`) });
  await addContent(db(), v.id, "cost_plan", { body: costPlan, sha256: sha256Hex(`c${v.id}`) });
  await page.goto(`/videos/${v.id}`);
  await expect(page.getByTestId("script-text")).toContainText("air scatters blue light");
  await page.goto(`/videos/${v.id}?tab=beats`);
  await expect(page.getByTestId("beat-list").locator("li")).toHaveCount(2);
  await page.goto(`/videos/${v.id}?tab=cost`);
  await expect(page.getByTestId("tab-panel")).toContainText("$2.5");
  await noPageScroll(page);
});
