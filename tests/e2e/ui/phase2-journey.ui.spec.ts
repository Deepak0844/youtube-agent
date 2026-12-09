import { expect, test } from "@playwright/test";
import { db, endQueuePool, seedScriptGate } from "../fixtures/queue";

test.afterAll(async () => {
  await endQueuePool();
});

test("the queue carries one film from script review to drawing without a page reload", async ({ page }) => {
  const topic = `phase-2-journey-${Date.now()}`;
  const { videoId } = await seedScriptGate(topic);
  await page.goto("/queue");
  // The queue is an inbox: open this video's item from the list.
  await page.getByRole("region", { name: "Waiting on you" }).getByRole("link", { name: new RegExp(topic) }).click();

  const card = page.getByRole("article", { name: new RegExp(topic) });
  await expect(card).toContainText("Script gate");
  await expect(card.getByTestId("script-text")).toBeVisible();
  await page.evaluate(() => ((window as unknown as { phase2Marker?: string }).phase2Marker = "kept"));
  await card.getByRole("button", { name: /^Approve script/ }).click();
  await expect(card).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { phase2Marker?: string }).phase2Marker)).toBe("kept");

  // The approval moved the film on: its drawing step is queued.
  const render = await db().query<{ status: string }>("select status from stage_runs where video_id = $1 and name = 'render'", [videoId]);
  expect(render.rows).toEqual([{ status: "queued" }]);
});
