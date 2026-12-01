import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { saveFilm3dCheck } from "../../../src/server/db/worker-film3d";
import { failStage, writeProgress } from "../../../src/server/db/stages";
import { filmAtLookGate, filmAtPlanGate, filmBeingMade } from "../../support/film";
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
  // every fact's link and note can be read without scrolling sideways, on a phone too
  for (const text of ["https://a.example/x", "a maker says so"]) {
    const box = (await card.getByText(text).first().boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  await expect(card.getByTestId("film-skipped")).toContainText("- broken line");
  expect(await card.locator('a[href^="javascript"], img, script, b').count()).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
  await expect(card.getByRole("button", { name: `Approve plan: ${f.topic}` })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

async function axeViolations(page: Page): Promise<string[]> {
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (c: unknown, o: unknown) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown[] }> }> }> } }).axe;
    const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] } });
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => String(n.target)).slice(0, 3).join(" | ")}`);
  });
}

// Set FILM_SHOTS to a folder to also keep a picture of every state, to look at.
async function look(page: Page, name: string) {
  // the real page, not its loading skeleton, is what is checked and pictured
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(await axeViolations(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  const dir = process.env.FILM_SHOTS;
  if (dir) await page.screenshot({ path: `${dir}/${name}-${page.viewportSize()!.width}.png`, fullPage: true });
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`the film screens, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("new video, the plan, a film being made and a film its limit stopped are all accessible", async ({ page }) => {
      await page.goto("/videos/new");
      await look(page, `new-${scheme}`);

      const f = await filmAtPlanGate(db(), { topic: `Film states ${scheme} ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, spentUsd: 0.5, facts: "- Microwaves heat water in food | sourced | https://a.example/microwaves | a maker's page says so\n- About 700 watts | typical | https://b.example/power | sources differ\n- broken line" });
      await page.goto(`/videos/${f.videoId}`);
      await expect(page.getByTestId("film-plan")).toBeVisible();
      await expect(page.getByTestId("gate-card")).not.toContainText("Held at the");
      await expect(page.getByTestId("video-style")).toHaveText("Style: Isometric Infographic");
      await expect(page.getByText("Waiting for your OK on the plan")).toBeVisible();
      await look(page, `plan-${scheme}`);

      const claim = await filmBeingMade(db(), f.videoId, 52);
      await writeProgress(db(), claim, 52, "Checking the sound");
      await page.goto(`/videos/${f.videoId}`);
      await expect(page.getByTestId("film-running")).toContainText("Make the film");
      await expect(page.getByTestId("film-running")).toContainText("about 52%");
      await expect(page.getByTestId("film-running")).toContainText("IST");
      await expect(page.getByTestId("film-now")).toContainText(/Checking the sound · updated .*IST/);
      await expect(page.getByTestId("film-money")).toContainText("₹48 of ₹400");
      await expect(page.getByRole("button", { name: "Allow ₹100 more" })).toHaveCount(0);
      await look(page, `making-${scheme}`);
      // no step's label runs into the next step's cell
      expect(await page.getByTestId("step-bar").evaluate((ol) => [...ol.children].every((li) => li.scrollWidth <= li.clientWidth))).toBe(true);

      await failStage(db(), claim, "Stopped: this film reached about ₹418, over its ₹400 limit.");
      await page.goto(`/videos/${f.videoId}`);
      await expect(page.getByRole("button", { name: "Allow ₹100 more" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Run Make the film again" })).toBeVisible();
      await look(page, `stopped-${scheme}`);

      await page.getByRole("button", { name: "Allow ₹100 more" }).click();
      await expect(page.getByTestId("film-money")).toContainText("of ₹500");
      await expect(page.getByRole("button", { name: "Allow ₹100 more" })).toHaveCount(0);
    });
  });
}

// A picture that is really there, so the card is looked at with something in it.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

for (const scheme of ["light", "dark"] as const) {
  test.describe(`3D films, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("the test pictures can be seen, opened, sent back with a note or approved", async ({ page }) => {
      const pictures = [1, 2, 3].map((n) => `look-0123abcd-${n}.png`);
      const f = await filmAtLookGate(db(), { topic: `Film look ${scheme} ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, pictures });
      const dir = path.join(process.env.E2E_STORAGE_ROOT!, "videos", f.videoId);
      mkdirSync(dir, { recursive: true });
      for (const name of pictures) writeFileSync(path.join(dir, name), PNG);
      await page.goto(`/videos/${f.videoId}`);
      const card = page.locator(`[data-testid="gate-card"][data-video="${f.videoId}"]`);
      await expect(card.getByTestId("gate-ask")).toContainText("Approving starts the long render, about 45 to 80 minutes");
      await expect(card.getByRole("link", { name: /Open test picture/ })).toHaveCount(3);
      await expect.poll(() => card.getByRole("img", { name: "Test picture 1" }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
      await expect(card.getByRole("button", { name: `Approve pictures: ${f.topic}` })).toBeEnabled();
      await expect(page.getByText("Waiting for your OK on the test pictures")).toBeVisible();
      await look(page, `look-${scheme}`);
    });

    test("New video offers 3D only when the worker says this computer can draw it", async ({ page }) => {
      await saveFilm3dCheck(db(), "3D films need the Mac render helper with Blender: the render helper does not answer.");
      await page.goto("/videos/new");
      await expect(page.getByTestId("film-3d-problem")).toContainText("does not answer");
      await expect(page.getByLabel("Style").locator('option[value="blender-3d"]')).toBeDisabled();

      await saveFilm3dCheck(db(), null);
      await page.goto("/videos/new");
      await page.getByLabel("Style").selectOption("blender-3d");
      await expect(page.getByTestId("film-3d-note")).toContainText("Rendering takes about 45 to 80 minutes");
      await expect(page.getByLabel("Shape").locator("option")).toHaveText(["Tall, 1080×1920 (a Short)"]);
      await look(page, `new-3d-${scheme}`);
    });
  });
}
