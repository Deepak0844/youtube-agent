import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openLookCode } from "@/worker/stages/film";

// What the owner's approval of a free-form film's test pictures is bound to: every file the AI wrote.
let film = "";
const put = (rel: string, body: string) => {
  mkdirSync(path.dirname(path.join(film, rel)), { recursive: true });
  writeFileSync(path.join(film, rel), body);
};
const code = async () => Buffer.concat((await openLookCode(film)).map((p) => Buffer.from(p))).toString("utf8");

beforeEach(() => {
  film = realpathSync(mkdtempSync(path.join(tmpdir(), "look-")));
  put("scene.js", "a");
  put("assets/car.glb", "model");
  put(".synced.json", JSON.stringify(["scene.js", "assets/car.glb"]));
});
afterEach(() => rmSync(film, { recursive: true, force: true }));

it("changes when a scene file or a model changes", async () => {
  const before = await code();
  put("assets/car.glb", "other");
  const after = await code();
  expect(after).not.toBe(before);
  put("scene.js", "b");
  expect(await code()).not.toBe(after);
});

it("does not change with what the app makes", async () => {
  const before = await code();
  put("words.json", "[1]");
  put("stills/t_1.jpg", "x");
  expect(await code()).toBe(before);
});
