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
  const box = page.getByTestId("script-box");
  await expect(box.getByText("It runs at twelve centimetres.")).toBeVisible();
  // a skipped fact line is warned about without opening anything
  await expect(box.getByTestId("film-skipped")).toContainText("- broken line");
  await page.waitForLoadState("networkidle");
  await box.getByRole("button", { name: /^Facts/ }).click();
  await expect(box.getByRole("link", { name: "https://a.example/x" })).toHaveAttribute("rel", "noreferrer");
  await expect(box.getByText("javascript:window.pwned=1")).toBeVisible();
  // every fact's link and note can be read without scrolling sideways, on a phone too
  for (const text of ["https://a.example/x", "a maker says so"]) {
    const at = (await box.getByText(text).first().boundingBox())!;
    expect(at.x + at.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  expect(await box.locator('a[href^="javascript"], img, script, b').count()).toBe(0);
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
      await expect(page.getByTestId("step-bar")).toContainText("Waiting for you");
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

test("a film's page fits one laptop screen, with its approval and its lists", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1440) < 1024, "laptop only");
  const lines = Array.from({ length: 40 }, (_, i) => `- Fact number ${i} | typical | https://b.example/${i} | sources differ`).join("\n");
  const f = await filmAtPlanGate(db(), { topic: `Film fits ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, facts: lines });
  for (const [width, height] of [[1440, 860], [1280, 720]] as const) {
    await page.setViewportSize({ width, height });
    for (const tab of ["script", "history"]) {
      await page.goto(`/videos/${f.videoId}?tab=${tab}`);
      await expect(page.getByTestId("tab-panel")).toBeVisible();
      await page.waitForLoadState("networkidle");
      const over = await page.evaluate(() => [document.documentElement, document.getElementById("main")!].map((el) => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth]));
      expect(over, `${tab} at ${width}x${height}`).toEqual([[0, 0], [0, 0]]);
      if (process.env.FILM_SHOTS) await page.screenshot({ path: `${process.env.FILM_SHOTS}/fits-${tab}-${width}.png` });
    }
  }
});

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
      const pics = page.getByTestId("media-box");
      await expect(pics.getByRole("link", { name: /Open test picture/ })).toHaveCount(3);
      await expect.poll(() => pics.getByRole("img", { name: "Test picture 1" }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
      await expect(card.getByRole("button", { name: `Approve pictures: ${f.topic}` })).toBeEnabled();
      await expect(page.getByTestId("step-bar")).toContainText("Waiting for you");
      await look(page, `look-${scheme}`);

      // a live refresh must not close the pop-up or lose a half-typed note
      await card.getByText("Ask for changes").click();
      const note = card.getByRole("textbox", { name: "Send back with a note" });
      await note.fill("show the notches closer");
      await db().query("update videos set created_at = '2020-01-02T06:00:00Z' where id = $1", [f.videoId]);
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await expect(page.getByText(/Started Jan 2, 2020/)).toBeVisible();
      await expect(note).toBeVisible();
      await expect(note).toHaveValue("show the notches closer");
      await page.keyboard.press("Escape");
      await expect(note).toBeHidden();
      // the note is still there, and sending it back works from the pop-up
      await card.getByText("Ask for changes").click();
      await expect(note).toHaveValue("show the notches closer");
      await card.getByRole("button", { name: `Send back: ${f.topic}` }).click();
      // new test pictures are made at once: the gate goes and the strip says the step is waiting to start
      await expect(page.getByTestId("stage-running")).toBeVisible();
      await expect(card).toHaveCount(0);
    });

    test("New video offers 3D only when the worker says this computer can draw it", async ({ page }) => {
      await saveFilm3dCheck(db(), "3D films need the Mac render helper with Blender: the render helper does not answer.");
      await page.goto("/videos/new");
      await expect(page.getByTestId("film-3d-problem")).toContainText("does not answer");
      await expect(page.locator('input[name="style"][value="blender-3d"]')).toBeDisabled();

      await saveFilm3dCheck(db(), null);
      await page.goto("/videos/new");
      await page.getByRole("radiogroup", { name: "Look" }).getByText("3D Cartoon World (Blender)", { exact: true }).click();
      await expect(page.getByTestId("film-3d-note")).toContainText("Rendering takes about 45 to 80 minutes");
      // tall only: Long video is off; 1080p is chosen and 720p can be picked
      await expect(page.locator("#film-orient")).toHaveValue("tall");
      await expect(page.locator('#film-orient option[value="wide"]')).toBeDisabled();
      await expect(page.locator('input[name="size"]')).toHaveValue("1080x1920");
      await page.locator("#film-quality").selectOption("720");
      await expect(page.locator('input[name="size"]')).toHaveValue("720x1280");
      await page.locator("#film-quality").selectOption("1080");
      await look(page, `new-3d-${scheme}`);
    });

    test("the browser cartoon world is always offered, is tall only and asks about test pictures", async ({ page }) => {
      await saveFilm3dCheck(db(), "3D films need the Mac render helper with Blender: the render helper does not answer.");
      await page.goto("/videos/new");
      await expect(page.getByLabel("Show me test pictures first")).toHaveCount(0);
      await page.getByRole("radiogroup", { name: "Look" }).getByText("3D Cartoon World (Mango)", { exact: true }).click();
      await expect(page.locator('#film-orient option[value="wide"]')).toBeDisabled();
      await expect(page.locator('input[name="size"]')).toHaveValue("1080x1920");
      const box = page.getByLabel("Show me test pictures first");
      await expect(box).not.toBeChecked();
      await expect(page.getByTestId("film-3d-note")).toContainText("Stops for you at the plan.");
      await box.check();
      await expect(page.getByTestId("film-3d-note")).toContainText("at the plan and at test pictures");
      await look(page, `new-cartoon-${scheme}`);
    });

    test("the same film in the other language is offered for 3D Cartoon World only, with the channels of that language", async ({ page }) => {
      await page.goto("/videos/new");
      await expect(page.getByTestId("film-also-unavailable")).toBeVisible();
      await expect(page.getByTestId("film-also")).toHaveCount(0);
      await page.getByRole("radiogroup", { name: "Look" }).getByText("3D Cartoon World (Mango)", { exact: true }).click();
      await expect(page.getByTestId("film-also-unavailable")).toHaveCount(0);
      const box = page.getByLabel("Also make it in Tamil");
      await expect(box).not.toBeChecked();
      await expect(page.locator('input[name="also"]')).toHaveValue("");
      await box.check();
      await expect(page.getByTestId("film-also-nochannel")).toContainText("No Tamil channel is connected");
      await expect(page.locator('input[name="also"]')).toHaveValue('[{"lang":"ta","channelId":null}]');
      await page.getByRole("radiogroup", { name: "Narration language" }).getByText("Tamil", { exact: true }).click();
      await expect(page.getByLabel("Also make it in English")).toBeVisible();
      await expect(page.locator('input[name="also"]')).toHaveValue('[{"lang":"en","channelId":null}]');
      await page.getByRole("radiogroup", { name: "Look" }).getByText("Isometric Infographic", { exact: true }).click();
      await expect(page.locator('input[name="also"]')).toHaveValue("");
    });
  });
}
