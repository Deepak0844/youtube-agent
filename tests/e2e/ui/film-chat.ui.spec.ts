import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { filmAtLookGate } from "../../support/film";
import { db, endQueuePool } from "../fixtures/queue";

// The Anything in 3D look: picked on the new film form, and talked to on the film's page. No AI, no box.
test.afterAll(async () => {
  await endQueuePool();
});

const JPG = Buffer.from("/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==", "base64");

async function look(page: Page, name: string) {
  await page.waitForLoadState("networkidle");
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const bad = await page.evaluate(async () => (await (window as unknown as { axe: { run: (c: unknown, o: unknown) => Promise<{ violations: Array<{ id: string }> }> } }).axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] } })).violations.map((v) => v.id));
  expect(bad).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (process.env.FILM_SHOTS) await page.screenshot({ path: `${process.env.FILM_SHOTS}/${name}-${page.viewportSize()!.width}.png`, fullPage: true });
}

test("the film's page has a chat box in place of the pop-up, and a message is sent from it", async ({ page }) => {
  const film = await filmAtLookGate(db(), { topic: `Chat ${Date.now()}`, style: "anything-3d" });
  const dir = path.join(process.env.E2E_STORAGE_ROOT!, "videos", film.videoId);
  mkdirSync(dir, { recursive: true });
  for (const n of [1, 2, 3]) writeFileSync(path.join(dir, `look-0123abcd-${n}.jpg`), JPG);
  await page.goto(`/videos/${film.videoId}`);
  const chat = page.getByTestId("film-chat");
  await expect(chat).toContainText("of ₹400");
  await expect(page.getByRole("button", { name: "Ask for changes" })).toHaveCount(0);
  await expect(page.getByTestId("gate-ask")).not.toContainText("45 to 80");
  await page.getByRole("link", { name: "Ask for changes" }).click();
  await expect(chat.getByRole("textbox")).toBeInViewport();
  await look(page, "chat-waiting");
  await chat.getByRole("textbox").fill("Make the crane bigger");
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("tab-panel")).toBeVisible();
  await expect.poll(async () => (await db().query("select 1 from approvals where video_id = $1 and decision = 'sent_back'", [film.videoId])).rowCount).toBe(1);
  await look(page, "chat-sent");
});

test("the new film form offers Anything in 3D", async ({ page }) => {
  await page.goto("/videos/new");
  await page.getByText("Anything in 3D", { exact: true }).click();
  await expect(page.getByTestId("film-3d-problem")).toHaveCount(0);
  await expect(page.getByLabel("Show me test pictures first")).toBeChecked();
  await look(page, "new-anything-3d");
});
