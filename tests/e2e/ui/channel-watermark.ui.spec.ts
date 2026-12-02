import { Buffer } from "node:buffer";
import { writeFileSync } from "node:fs";
import pg from "pg";
import { expect, test } from "@playwright/test";

// The Watermark box of a channel: save text (Tamil), save a logo, move it, remove it. A throwaway channel row; no money, no Google.
const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const CHANNEL = `UCe2e${stamp}`.slice(0, 40);
const TITLE = `Watermark channel ${stamp}`;
// A 1×1 white PNG.
const LOGO = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=", "base64");
let db: pg.Pool;

test.beforeAll(async () => {
  db = new pg.Pool({ connectionString: process.env.E2E_DATABASE_URL, max: 2 });
  const a = await db.query<{ id: string }>("insert into google_accounts (google_sub, email) values ($1, $2) returning id", [`e2e-sub-${stamp}`, `e2e-${stamp}@example.com`]);
  await db.query("insert into youtube_channels (google_account_id, channel_id, title, token_secret_name, status) values ($1, $2, $3, $4, 'connected')", [a.rows[0]!.id, CHANNEL, TITLE, `e2e-tok-${stamp}`]);
});
test.afterAll(async () => {
  await db.query("delete from youtube_channels where channel_id = $1", [CHANNEL]);
  await db.query("delete from google_accounts where google_sub = $1", [`e2e-sub-${stamp}`]);
  await db.end();
});

const saved = async () => (await db.query<{ kind: string | null; corner: string | null; text: string | null; bytes: number | null }>("select watermark_kind as kind, watermark_corner as corner, watermark_text as text, octet_length(watermark_png) as bytes from youtube_channels where channel_id = $1", [CHANNEL])).rows[0]!;

test("Channels: a text mark and a logo mark can be saved, moved and removed", async ({ page }, info) => {
  await page.goto("/settings/channels");
  const row = page.getByRole("listitem").filter({ hasText: TITLE });
  const open = async () => row.locator("summary", { hasText: "Watermark" }).click();
  const save = async () => {
    await row.getByRole("button", { name: "Save watermark" }).click();
    await expect(row.getByRole("status")).toHaveText("Watermark saved.");
  };
  await open();
  await row.getByLabel("Text", { exact: true }).check();
  await row.getByLabel("Words").fill("தமிழ் அறிவியல் சேனல் @channel 40 chars");
  await expect(row.getByAltText("Watermark preview")).toBeVisible();
  // Stands for a video frame: dark in both themes, or a white mark could not be seen.
  await expect(row.getByTestId("watermark-frame")).toHaveCSS("background-color", "rgb(38, 38, 38)");
  await page.screenshot({ path: info.outputPath("text.png"), fullPage: true });
  await save();
  const drawn = await db.query<{ png: Buffer }>("select watermark_png as png from youtube_channels where channel_id = $1", [CHANNEL]);
  writeFileSync(info.outputPath("mark.png"), drawn.rows[0]!.png);
  expect(await saved()).toMatchObject({ kind: "text", corner: "top-right", text: "தமிழ் அறிவியல் சேனல் @channel 40 chars" });
  expect((await saved()).bytes).toBeGreaterThan(1000);

  await page.reload();
  await open();
  await expect(row.getByLabel("Words")).toHaveValue("தமிழ் அறிவியல் சேனல் @channel 40 chars");
  await row.getByLabel("Logo image").check();
  await row.getByLabel("Logo (PNG, up to 1 MB)").setInputFiles({ name: "logo.jpg", mimeType: "image/jpeg", buffer: Buffer.from("JFIF not a png") });
  await row.getByRole("button", { name: "Save watermark" }).click();
  await expect(row.getByRole("status")).toHaveText("The picture must be a PNG file.");
  await row.getByLabel("Logo (PNG, up to 1 MB)").setInputFiles({ name: "big.png", mimeType: "image/png", buffer: Buffer.alloc(3_000_000) });
  await row.getByRole("button", { name: "Save watermark" }).click();
  await expect(row.getByRole("status")).toHaveText("The picture is larger than 1 MB.");
  await row.getByLabel("Logo (PNG, up to 1 MB)").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: LOGO });
  await save();
  expect(await saved()).toMatchObject({ kind: "logo", corner: "top-right", bytes: LOGO.length });

  await page.reload();
  await open();
  await row.getByLabel("Corner").selectOption("bottom-left");
  await save();
  expect(await saved()).toMatchObject({ kind: "logo", corner: "bottom-left", bytes: LOGO.length });
  await page.screenshot({ path: info.outputPath("logo.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await row.getByLabel("None", { exact: true }).check();
  // The message from the save before is still showing, so the database is what is waited for.
  await row.getByRole("button", { name: "Save watermark" }).click();
  await expect.poll(saved).toEqual({ kind: null, corner: null, text: null, bytes: null });
});
