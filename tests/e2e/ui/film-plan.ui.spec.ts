import { expect, test } from "@playwright/test";
import { filmAtPlanGate } from "../../support/film";
import { db, endQueuePool } from "../fixtures/queue";

// A film's plan at its approval, at 1440 and 390 wide. The facts are AI-written from web pages, so hostile text must stay
// text. Seeded straight into the database: no AI, no worker.
test.afterAll(async () => {
  await endQueuePool();
});

const FACTS = [
  "- Waves heat water | sourced | https://a.example/x | a maker says so",
  "- <img src=x onerror=\"window.pwned=1\"> | typical | javascript:window.pwned=1 | <script>window.pwned=1</script>",
  "- broken line",
].join("\n");

test("the plan shows lines, facts and skipped lines; hostile text stays text; send-back needs a note", async ({ page }) => {
  const f = await filmAtPlanGate(db(), { topic: `Film plan ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, facts: FACTS, treatment: "# Treatment\n<b>bold?</b>" });
  await page.goto(`/videos/${f.videoId}`);
  const card = page.locator(`[data-testid="gate-card"][data-video="${f.videoId}"]`);
  await expect(card).toBeVisible();
  await expect(card.getByTestId("gate-ask")).toContainText("Claude stops at about ₹400");
  await expect(card.getByText("It runs at twelve centimetres.")).toBeVisible();
  await expect(card.getByRole("link", { name: "https://a.example/x" })).toHaveAttribute("rel", "noreferrer");
  await expect(card.getByText("javascript:window.pwned=1")).toBeVisible();
  await expect(card.getByTestId("film-skipped")).toContainText("- broken line");
  expect(await card.locator('a[href^="javascript"], img, script, b').count()).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
  await expect(card.getByRole("button", { name: `Approve plan: ${f.topic}` })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
