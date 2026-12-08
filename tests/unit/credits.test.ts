import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkAssets, rememberHosts } from "@/server/mango/credits";

let root = "", film = "";
const asset = (name: string) => writeFileSync(path.join(film, "assets", name), "x");
const list = (entries: unknown) => writeFileSync(path.join(film, "assets.json"), typeof entries === "string" ? entries : JSON.stringify(entries));
const entry = (o: object = {}) => ({ file: "assets/car.glb", url: "https://polyhaven.com/a/car", license: "CC-BY", author: "Ann", ...o });

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "credits-")));
  film = path.join(root, "mango");
  mkdirSync(path.join(film, "assets"), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const check = (hosts = ["polyhaven.com"]) => checkAssets(film, hosts);

describe("checkAssets", () => {
  it("gives a credit line for a good entry and no warning", async () => {
    asset("car.glb");
    list([entry()]);
    expect(await check()).toEqual({ credits: ["assets/car.glb by Ann (CC-BY) https://polyhaven.com/a/car"], warnings: [] });
  });

  it("warns about a file with no source", async () => {
    asset("car.glb");
    list([]);
    expect((await check()).warnings).toEqual([expect.stringMatching(/assets\/car\.glb: no source given/)]);
  });

  it("warns about a licence that is not CC0 or CC-BY", async () => {
    asset("car.glb");
    list([entry({ license: "CC-BY-NC" })]);
    expect((await check()).warnings).toEqual([expect.stringMatching(/CC-BY-NC.*check/i)]);
  });

  it("warns when the box never visited the site it names", async () => {
    asset("car.glb");
    list([entry()]);
    expect((await check(["example.com"])).warnings).toEqual([expect.stringMatching(/not downloaded from polyhaven\.com/)]);
  });

  it("warns, and does not fail, when assets.json is missing or broken", async () => {
    asset("car.glb");
    expect((await check()).warnings).toHaveLength(1);
    list("{not json");
    expect((await check()).warnings).toHaveLength(1);
  });

  it("says nothing for a film with no assets", async () => {
    rmSync(path.join(film, "assets"), { recursive: true });
    expect(await check()).toEqual({ credits: [], warnings: [] });
  });

  it("strips control characters from what it prints", async () => {
    asset("car.glb");
    list([entry({ author: "A\u001b[31m\nnn‮", license: "x\ny" })]);
    const r = await check();
    // eslint-disable-next-line no-control-regex
    for (const line of [...r.credits, ...r.warnings]) expect(line).not.toMatch(/[\u0000-\u001f‮]/);
  });
});

describe("rememberHosts", () => {
  it("keeps every host ever seen for the film, outside the film folder", async () => {
    await rememberHosts(film, ["a.com"]);
    expect(await rememberHosts(film, ["b.com", "a.com"])).toEqual(["a.com", "b.com"]);
    expect(await rememberHosts(film, [])).toEqual(["a.com", "b.com"]);
  });
});
