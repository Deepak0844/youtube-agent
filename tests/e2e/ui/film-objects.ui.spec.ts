import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { filmAtLookGate, filmAtPlanGate, filmMade } from "../../support/film";
import { db, endQueuePool } from "../fixtures/queue";

// A 3D film's own new objects on the three screens that show them: named at the test pictures, kept from the made
// film's page, removed in Settings. Seeded straight into the database and the storage folder: no AI, no Blender.
test.afterAll(async () => {
  await endQueuePool();
});

// A one-colour picture. Set OBJECT_PICTURE to a real object picture to look at the screens with it.
const JPG = Buffer.from("/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==", "base64");
const GLB = path.resolve("engine-kit/cartoon-world/models/cone.glb");
const FACTS = { size: [3.2, 8.4, 6.1], colours: ["F2B21F"], wheels: true, swing: null };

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
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(await axeViolations(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  const dir = process.env.FILM_SHOTS;
  if (dir) await page.screenshot({ path: `${dir}/${name}-${page.viewportSize()!.width}.png`, fullPage: true });
}

function put(videoId: string, name: string, body: Buffer | string) {
  const dir = path.join(process.env.E2E_STORAGE_ROOT!, "videos", videoId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, name), body);
  return path.join(dir, name);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`a film's new objects, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("are named at the test pictures, kept from the film's page and removed in Settings", async ({ page }) => {
      rmSync(path.join(process.env.E2E_STORAGE_ROOT!, "assets", "library3d"), { recursive: true, force: true });
      const stamp = `${scheme} ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const waiting = await filmAtLookGate(db(), { topic: `Objects look ${stamp}`, objects: ["crane", "road-roller"] });
      for (const n of [1, 2, 3]) put(waiting.videoId, `look-0123abcd-${n}.jpg`, JPG);
      await page.goto(`/videos/${waiting.videoId}`);
      await expect(page.getByTestId("film-new-objects")).toHaveText("New in this film: crane, road-roller");
      await look(page, `objects-look-${scheme}`);

      // the shared helper can only finish a flat film; the page reads the finished step's result the same way
      const made = await filmAtPlanGate(db(), { topic: `Objects made ${stamp}` });
      await filmMade(db(), made.videoId, { objects: ["crane"] });
      copyFileSync(GLB, put(made.videoId, "object-crane.glb", ""));
      const picture = put(made.videoId, "object-crane.jpg", JPG);
      if (process.env.OBJECT_PICTURE) copyFileSync(process.env.OBJECT_PICTURE, picture);
      put(made.videoId, "object-crane.json", JSON.stringify(FACTS));

      await page.goto(`/videos/${made.videoId}`);
      await page.waitForLoadState("networkidle");
      // on a narrow screen the picture side is behind a switch
      if ((page.viewportSize()?.width ?? 1440) < 1024) await page.getByRole("group", { name: "Show" }).getByRole("button", { name: /Pictures|Video/ }).click();
      const box = page.getByTestId("new-objects");
      await expect.poll(() => box.getByRole("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
      await look(page, `objects-keep-${scheme}`);
      await box.getByRole("button", { name: "Keep crane" }).click();
      await expect(box.getByText("Kept", { exact: true })).toBeVisible();
      await expect(box.getByRole("button")).toHaveCount(0);
      await look(page, `objects-kept-${scheme}`);

      await page.goto("/settings/assets");
      const kept = page.getByTestId("kept-objects");
      await expect.poll(() => kept.getByRole("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
      await expect(kept).toContainText("3.2 × 8.4 × 6.1 m");
      await look(page, `objects-settings-${scheme}`);
      await kept.getByRole("button", { name: "Remove crane" }).click();
      await expect(page.getByText("Nothing is kept yet.")).toBeVisible();
      const audit = await db().query("select event from audit_log where event in ('object.kept', 'object.removed') and detail->>'name' = 'crane' order by id desc limit 2");
      expect(audit.rows.map((r) => r.event)).toEqual(["object.removed", "object.kept"]);
    });
  });
}
