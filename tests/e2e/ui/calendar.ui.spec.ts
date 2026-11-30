import { expect, test } from "@playwright/test";

// Runs with the seeded owner's session. Read only page: checks the frame and the link to the settings page.
test("Calendar: panels load and settings are changed elsewhere", async ({ page }) => {
  await page.goto("/calendar");
  await expect(page.getByRole("heading", { name: "Calendar", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Overnight drafting" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Recent scheduler activity", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Idea backlog", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Upload queue", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Uploaded", level: 2 })).toBeVisible();
  await page.getByRole("link", { name: "Settings, Schedule" }).click();
  await expect(page.getByRole("heading", { name: "Schedule", level: 1 })).toBeVisible();
});
