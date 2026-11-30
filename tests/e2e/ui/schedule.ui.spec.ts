import { expect, test } from "@playwright/test";

// Runs with the seeded owner's session.
test("Schedule: no overnight drafting, the automatic jobs save", async ({ page }) => {
  await page.goto("/settings/schedule");
  await expect(page.getByRole("heading", { name: "Schedule", level: 1 })).toBeVisible();
  await expect(page.getByLabel("Draft videos overnight")).toHaveCount(0);
  await expect(page.getByText(/overnight/i)).toHaveCount(0);

  await page.getByLabel("Review hour (IST)").fill("19");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByRole("status")).toContainText("Saved.");

  // put it back so other specs see the default
  await page.getByLabel("Review hour (IST)").fill("20");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByRole("status")).toContainText("Saved.");
});
