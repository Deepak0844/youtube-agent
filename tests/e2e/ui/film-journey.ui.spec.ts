import { expect, test } from "@playwright/test";
import { filmAtPlanGate, filmMade } from "../../support/film";
import { db, endQueuePool } from "../fixtures/queue";

// A made film's video page: its downloads and its tabs, at 1440 and 390 wide. Seeded straight into the database: no AI,
// no worker.
test.afterAll(async () => {
  await endQueuePool();
});

for (const scheme of ["light", "dark"] as const) {
  test.describe(`a made film, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("offers its captions and credits, and its script box and cost pop-up speak about a film", async ({ page }) => {
      const f = await filmAtPlanGate(db(), { topic: `Film made ${scheme} ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, treatment: "# Treatment\n<b>bold?</b>" });
      await filmMade(db(), f.videoId);
      const sound = async () => {
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await page.waitForLoadState("networkidle");
        await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
        expect(await page.evaluate(async () => {
          const axe = (window as unknown as { axe: { run: (c: unknown, o: unknown) => Promise<{ violations: Array<{ id: string }> }> } }).axe;
          return (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] } })).violations.map((v) => v.id);
        })).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        if (process.env.FILM_SHOTS) await page.screenshot({ path: `${process.env.FILM_SHOTS}/made-${scheme}-${page.url().split("tab=")[1] ?? "top"}-${page.viewportSize()!.width}.png`, fullPage: true });
      };

      await page.goto(`/videos/${f.videoId}?tab=script`);
      const panel = page.getByTestId("tab-panel");
      await expect(panel.getByTestId("film-lines")).toContainText("It runs at twelve centimetres.");
      await expect(panel.getByTestId("film-treatment")).toContainText("<b>bold?</b>");
      await expect(panel.getByTestId("beat-table")).toHaveCount(0);
      await expect(panel).not.toContainText("Style: default");
      // a narrow screen shows the script or the video, picked by a switch
      if (page.viewportSize()!.width < 1024) await page.getByRole("group", { name: "Show" }).getByRole("button", { name: /^(Video|Pictures)$/ }).click();
      for (const name of ["Captions (subtitles.srt)", "Credits (CREDITS.txt)"]) await expect(page.getByRole("link", { name })).toHaveAttribute("href", /^\/api\/media\/videos\//);
      await sound();

      await page.goto(`/videos/${f.videoId}?tab=cost`);
      await page.getByTestId("cost-button").click();
      await expect(page.getByTestId("film-cost-note")).toBeVisible();
      await expect(panel).not.toContainText("The build step writes it");
      await sound();
    });
  });
}
