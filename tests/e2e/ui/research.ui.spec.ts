import { expect, test } from "@playwright/test";

// Runs with the seeded owner's session. Only looks at the page frame: pressing a button would call YouTube.
test("Research lives in the Ideas page: the old link lands on its tab", async ({ page }) => {
  await page.goto("/research");
  await expect(page).toHaveURL(/\/ideas\?tab=channels/);
  await expect(page.getByRole("heading", { name: "Ideas", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Channels I learn from" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("search-counter")).toHaveText("Searches today: 0 of 90");
  await expect(page.getByRole("link", { name: "Research", exact: true })).toHaveCount(0);
});
