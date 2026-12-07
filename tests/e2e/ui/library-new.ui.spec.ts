import { expect, test, type Page } from "@playwright/test";
import { createVideoRow } from "../../../src/server/db/videos";
import { db, endQueuePool } from "../fixtures/queue";

// Runs with the seeded owner's session at 1440 and 390 wide. The database is shared across specs, so each test uses its own
// unique topic and looks only at its own row.
test.afterAll(async () => {
  await endQueuePool();
});

const stamp = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const noPageScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

// The engine is off in this database (its default), so nothing here can start a film or spend anything.
test("New video offers the film form, says the cost, and explains why a film cannot start yet", async ({ page }) => {
  await page.goto("/videos/new");
  await expect(page.getByRole("heading", { level: 1, name: "New video" })).toBeVisible();
  await expect(page.getByTestId("film-cost")).toContainText("₹400");
  await expect(page.getByTestId("film-blocker")).toContainText("switched off");
  await expect(page.getByRole("radiogroup", { name: "Length" }).getByRole("radio")).toHaveCount(5);
  await expect(page.getByRole("radio", { name: "12 to 18 seconds (a quick hook)" })).toHaveCount(1);
  await expect(page.getByRole("radio", { name: "30 to 60 seconds" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "60 to 90 seconds" })).toHaveCount(1);
  await expect(page.getByRole("radio", { name: "120 to 150 seconds" })).toHaveCount(1); // the default look is 2D
  await expect(page.locator('input[name="style"]')).toHaveCount(37);
  expect(await page.locator('input[name="style"]').evaluateAll((all) => all.map((e) => (e as HTMLInputElement).value)).then((v) => v.slice(0, 4))).toEqual(["iso-infographic", "whiteboard", "blender-3d", "cartoon-world"]);
  // the search narrows the looks and says when nothing matches
  await page.getByLabel("Search looks").fill("cartoon");
  await expect(page.getByRole("radiogroup", { name: "Look" }).locator("label:visible")).toHaveCount(5);
  await expect(page.locator('input[name="style"]')).toHaveCount(37); // the others stay in the form, so the chosen look is always sent
  await page.getByLabel("Search looks").fill("zzzz");
  await expect(page.getByTestId("film-look-empty")).toBeVisible();
  await page.getByLabel("Search looks").fill("");
  await page.getByRole("radiogroup", { name: "Look" }).getByText("Whiteboard", { exact: true }).click();
  await expect(page.locator('input[name="style"]:checked')).toHaveValue("whiteboard");
  await expect(page.getByLabel("Voice pace").locator("option")).toHaveText(["Normal", "10% slower", "15% slower", "20% slower"]);
  await noPageScroll(page);
  await page.getByText("More settings").click();
  // No drop-down cuts its chosen words off: each is at least as wide as it would be if it sized itself to its longest option.
  // 1280 is the narrowest width with the widest-screen layout.
  const own = page.viewportSize()!;
  for (const width of own.width > 700 ? [1280, 1440] : [own.width]) {
    await page.setViewportSize({ width, height: own.height });
    const cut = await page.locator("form select").evaluateAll((all) => all.flatMap((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      Object.assign(copy.style, { position: "absolute", visibility: "hidden", width: "auto" });
      el.parentElement!.append(copy);
      const need = copy.getBoundingClientRect().width;
      copy.remove();
      return el.getBoundingClientRect().width + 1 < need ? [el.id] : [];
    }));
    expect(cut, `at ${width} wide`).toEqual([]);
  }
  await page.setViewportSize(own);

  await page.getByLabel("Topic").fill("How a microwave heats food");
  await page.getByLabel("Notes for the director (optional)").fill("keep it calm");
  await page.getByRole("button", { name: "Start film" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "switched off" })).toBeVisible();
  // a refusal keeps what was typed
  await expect(page.getByLabel("Topic")).toHaveValue("How a microwave heats food");
  await expect(page.locator('input[name="style"]:checked')).toHaveValue("whiteboard");
  await expect(page.getByLabel("Notes for the director (optional)")).toHaveValue("keep it calm");
  await expect(page).toHaveURL(/\/videos\/new$/);
});

test("Videos filters narrow the list and an unmatched filter shows the empty state", async ({ page }) => {
  const topic = `Filter me ${stamp()}`;
  await createVideoRow(db(), { format: "short", kind: "mango", language: "ml", topic });

  await page.goto("/videos?language=ml");
  await expect(page.locator("[data-video]", { hasText: topic })).toHaveCount(1);
  await page.goto("/videos?language=hi");
  await expect(page.locator("[data-video]", { hasText: topic })).toHaveCount(0);
  await page.goto("/videos?format=long");
  await expect(page.getByRole("heading", { name: "No results for these filters" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Clear filters" })).toHaveAttribute("href", "/videos");
  await noPageScroll(page);
});

test("nav: Videos and New video are reachable and only the current one is marked", async ({ page }) => {
  const phone = (page.viewportSize()?.width ?? 1440) < 768;
  await page.goto("/videos/new");
  await page.waitForLoadState("networkidle");
  if (phone) await page.getByRole("navigation", { name: "Bottom" }).getByRole("button", { name: "Make" }).click();
  const nav = page.getByRole("navigation", { name: phone ? "Make pages" : "Primary" });
  await expect(nav.getByRole("link", { name: "New video" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Videos" })).not.toHaveAttribute("aria-current", /.+/);
});

test("pages: changing a filter on page 2 goes back to page 1", async ({ page }) => {
  await page.goto("/videos?page=2&size=25");
  await page.getByRole("navigation", { name: "Format" }).getByRole("link", { name: "Short" }).click();
  await expect(page).not.toHaveURL(/page=/);
});
