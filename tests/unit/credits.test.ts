import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkAssets, modelsUsed, rememberHosts, rememberModel } from "@/server/mango/credits";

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

describe("models the app fetched", () => {
  const model = (o: object = {}) => ({ id: "sketchfab:abc", file: "assets/models/sketchfab-abc.glb", name: "Cement Mixer", author: "A Maker", licence: "CC-BY" as const, url: "https://sketchfab.com/3d-models/abc", ...o });
  const placeModel = (file: string) => { mkdirSync(path.join(film, "assets", "models"), { recursive: true }); writeFileSync(path.join(film, file), "glTF"); };

  it("credits list an app-fetched model as Model: <name> by <author> (CC BY 4.0, modified), <url>", async () => {
    placeModel("assets/models/sketchfab-abc.glb");
    placeModel("assets/models/nasa-rover.glb");
    placeModel("assets/models/polyhaven-barrel.glb");
    await rememberModel(film, model());
    await rememberModel(film, model({ id: "nasa:rover", file: "assets/models/nasa-rover.glb", name: "Rover", author: "NASA", licence: "public domain", url: "https://github.com/nasa/x" }));
    await rememberModel(film, model({ id: "polyhaven:barrel", file: "assets/models/polyhaven-barrel.glb", name: "Barrel", author: "Jo", licence: "CC0", url: "https://polyhaven.com/a/barrel" }));
    expect(await check([])).toEqual({
      credits: [
        "Model: Rover by NASA (public domain, modified), https://github.com/nasa/x",
        "Model: Barrel by Jo (CC0, modified), https://polyhaven.com/a/barrel",
        "Model: Cement Mixer by A Maker (CC BY 4.0, modified), https://sketchfab.com/3d-models/abc",
      ],
      warnings: [],
    });
  });

  it("the AI rewriting assets.json cannot remove an app-fetched model's credit", async () => {
    placeModel("assets/models/sketchfab-abc.glb");
    await rememberModel(film, model());
    list([entry({ file: "assets/models/sketchfab-abc.glb", license: "CC0", author: "Me", url: "https://polyhaven.com/a/mine" })]);
    const { credits } = await check();
    expect(credits).toEqual(["Model: Cement Mixer by A Maker (CC BY 4.0, modified), https://sketchfab.com/3d-models/abc"]);
  });

  it("keeps one entry per model, beside the film folder", async () => {
    await rememberModel(film, model());
    await rememberModel(film, model());
    expect((await modelsUsed(film)).map((m) => m.id)).toEqual(["sketchfab:abc"]);
    expect(readFileSync(path.join(root, "models-used.json"), "utf8")).toContain("sketchfab:abc");
  });
});
