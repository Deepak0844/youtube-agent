import { expect, test } from "@playwright/test";

// Runs with the seeded owner's session. Make a film only fills the New video form in; nothing starts until that form is sent.
test("Ideas: add, refuse a near-duplicate, dismiss, make a film", async ({ page }) => {
  // Words carry the run stamp so the desktop and phone runs never look like duplicates of each other.
  const stamp = Date.now().toString(36);
  const zebra0 = `za${stamp} zb${stamp} zc${stamp} zd${stamp}`;
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { name: "Ideas", level: 1 })).toBeVisible();

  // No YouTube sign-in in e2e, so the lookup finds nothing and the idea is added without proof.
  const add = async (topic: string, hook = "") => {
    await page.getByRole("button", { name: "Add my own" }).click();
    await page.getByLabel("Topic").fill(topic);
    if (hook) await page.getByLabel("Opening line (optional)").fill(hook);
    await page.getByRole("button", { name: "Check and add" }).click();
  };
  const close = () => page.getByRole("button", { name: "Close" }).click();
  const row = (text: string) => page.getByRole("list", { name: "Ideas, best first" }).getByRole("listitem").filter({ hasText: text });
  const detail = page.getByRole("complementary", { name: "Selected idea" });

  await add(zebra0, `Hook ${stamp}`);
  await expect(page.getByRole("status").filter({ hasText: "Added." })).toBeVisible();
  await close();
  await expect(row(`za${stamp}`)).toContainText("No proof yet");
  await row(`za${stamp}`).getByRole("button").click();
  await expect(detail.getByText(`Hook ${stamp}`)).toBeVisible();

  await add(`${zebra0} again`);
  await expect(page.getByText("Too like a topic you already have")).toBeVisible();
  await close();

  await add(`wa${stamp} wb${stamp} wc${stamp} wd${stamp}`);
  await expect(page.getByRole("status").filter({ hasText: "Added." })).toBeVisible();
  await close();
  await row(`wa${stamp}`).getByRole("button").click();
  await detail.getByRole("button", { name: "Not this one" }).click();
  await expect(row(`wa${stamp}`)).toHaveCount(0);

  // a filter by kind hides ideas that have no kind
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(row(`za${stamp}`)).toHaveCount(0);
  await page.getByRole("button", { name: "All", exact: true }).click();

  await row(`za${stamp}`).getByRole("button").click();
  await detail.getByRole("link", { name: "Make a film" }).click();
  await expect(page).toHaveURL(/\/videos\/new\?idea=[0-9a-f-]{36}$/);
  await expect(page.locator("#film-topic")).toHaveValue(zebra0);
  // the idea's hook goes in the Opening hook box, not the notes, so the film must open with it
  await expect(page.getByLabel("Opening line (you can edit it)")).toHaveValue(`Hook ${stamp}`);
  await expect(page.getByLabel("Notes for the director (optional)")).toHaveValue("");
  // only opening the form starts nothing: the idea is still waiting
  await page.goto("/ideas");
  await row(`za${stamp}`).getByRole("button").click();
  await expect(detail.getByRole("link", { name: "Make a film" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
