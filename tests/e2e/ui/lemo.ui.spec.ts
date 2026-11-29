import { mkdirSync, writeFileSync } from "node:fs";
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

const SCRIPT = JSON.stringify({ lines: [{ id: "l01", text: "You must take a train to an island." }], sources: [{ claim: "Opened 1914", confidence: "good", url: "https://example.org/a-very-long-source-address/that-must-wrap-on-a-phone-screen-without-sideways-scrolling" }], invented: ["the rock road"] });

test("a You build film is brought in only after the script and the picture are approved", async ({ page }) => {
  await page.goto("/videos/new");
  await page.waitForLoadState("networkidle");
  await page.getByRole("tab", { name: "Lemo" }).click();
  await page.getByLabel("Video type").selectOption("you_build");
  await expect(page.getByLabel("Shape")).toHaveCount(0);
  await page.getByLabel("Topic").fill(`a bridge ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  await page.getByLabel("Voice name").fill("Demo Voice");
  await page.getByRole("button", { name: "Create film" }).click();
  await page.waitForURL(/\/videos\/[0-9a-f-]{36}\?tab=session$/);
  const id = /videos\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  expect((await db().query("select video_type, cap_inr from lemo_films where video_id = $1", [id])).rows[0]).toEqual({ video_type: "you_build", cap_inr: 500 });
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("lemo-status")).toHaveText("Running", { timeout: 15_000 });
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByTestId("lemo-status")).toHaveText("Stopped", { timeout: 15_000 });

  const folder = path.join(process.env.E2E_LEMO_FILMS!, id);
  writeFileSync(path.join(folder, "out", "final.mp4"), "film");
  await page.getByRole("button", { name: "Film is done" }).click();
  await expect(page.getByText("Approve the script and the picture in the app first.")).toBeVisible({ timeout: 15_000 });

  mkdirSync(path.join(folder, "youbuild"), { recursive: true });
  writeFileSync(path.join(folder, "youbuild", "script.json"), SCRIPT);
  await expect(page.getByRole("button", { name: "Approve script" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Approve script" }).click();
  await expect(page.getByRole("button", { name: "Approve script" })).toHaveCount(0, { timeout: 15_000 });
  writeFileSync(path.join(folder, "youbuild", "still.png"), PNG);
  await expect(page.getByRole("img", { name: "Sample picture" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Approve picture" }).click();
  await expect(page.getByRole("button", { name: "Approve picture" })).toHaveCount(0, { timeout: 15_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await page.getByRole("button", { name: "Film is done" }).click();
  await expect(page.getByText("Bringing the film in.")).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await db().query("select name from stage_runs where video_id = $1", [id])).rows.map((r) => r.name)).toEqual(["lemo_import"]);
});
