import { writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { db, endQueuePool } from "../fixtures/queue";

// The Lemo tab and its session screen. The helper is the real one with a stand-in terminal (global-setup.ts); no Claude, no worker.
test.afterAll(async () => {
  await endQueuePool();
});

// A 1x1 PNG, as lemo's storyboard pictures would be.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

test("make a lemo film, talk to its session, see its pictures and say it is done", async ({ page }) => {
  const topic = `How a fridge works ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await page.goto("/videos/new");
  await page.waitForLoadState("networkidle");
  await page.getByRole("tab", { name: "Lemo" }).click();
  await page.getByLabel("Topic").fill(topic);
  await page.getByLabel("Voice name").fill("Demo Voice");
  await page.getByRole("button", { name: "Create film" }).click();
  await page.waitForURL(/\/videos\/[0-9a-f-]{36}\?tab=session$/);
  const id = /videos\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  expect((await db().query("select 1 from stage_runs where video_id = $1", [id])).rowCount).toBe(0); // no app step runs before the film is brought in

  await page.waitForLoadState("networkidle");
  // Create film starts the session by itself, with the terminal hidden.
  await expect(page.getByTestId("lemo-status")).toHaveText("Running", { timeout: 15_000 });
  await expect(page.getByTestId("lemo-activity")).toContainText("Starting");
  const terminal = page.getByTestId("lemo-terminal");
  await expect(terminal).toHaveCount(0);
  await page.getByRole("button", { name: "Show terminal" }).click();
  await expect(terminal).toContainText("lemo asks: which story?", { timeout: 15_000 });
  await terminal.click();
  await page.keyboard.type("b");
  await expect(terminal).toContainText("typed:b");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  const folder = path.join(process.env.E2E_LEMO_FILMS!, id);
  writeFileSync(path.join(folder, "out", "board.png"), PNG);
  writeFileSync(path.join(folder, "out", "final.mp4"), "film");
  await expect(page.getByRole("img", { name: "out/board.png" })).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "Stop" }).click(); // one session at a time: the next browser size needs the slot
  await expect(page.getByTestId("lemo-status")).toHaveText("Stopped", { timeout: 15_000 });
  await page.getByRole("button", { name: "Film is done" }).click();
  await expect(page.getByText("Bringing the film in.")).toBeVisible();
  await expect.poll(async () => (await db().query("select name from stage_runs where video_id = $1", [id])).rows.map((r) => r.name)).toEqual(["lemo_import"]);
});
