import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boxDir } from "@/server/box/box";
import { selectBox } from "@/server/box/client";
import { modelTools } from "@/server/box/model-tools";
import { modelsUsed } from "@/server/mango/credits";
import { modelCache } from "@/server/models/cache";
import { glbFacts } from "@/server/models/glb";
import type { SourceDeps } from "@/server/models/sources";
import { assertDockerUp } from "../support/infra";
import { dockerOk } from "../support/docker";

// get_model on this computer's real box: a glTF with a separate buffer and texture (a hand-made CC0 fixture, served as if
// from Poly Haven) is slimmed by gltf-transform in the box into one GLB that needs no outside file and no decoder.

const ID = "01890000-0000-7000-8000-00000000b0d1";
const FIXTURE = path.resolve("tests/fixtures/models/tri");
const DL = "https://dl.polyhaven.org/file/test/";
const signal = new AbortController().signal;

const sources: SourceDeps = {
  getKey: async () => null,
  fetch: async (url) => {
    if (url.startsWith("https://api.polyhaven.com/assets")) return Response.json({ Fixture_Tri: { name: "Fixture Triangle", tags: ["triangle"], categories: ["test"], authors: { "Test Maker": "All" }, polycount: 1 } });
    if (url.startsWith("https://api.polyhaven.com/files/Fixture_Tri")) return Response.json({ gltf: { "1k": { gltf: { url: `${DL}tri.gltf`, include: { "tri.bin": { url: `${DL}tri.bin` }, "textures/tex.png": { url: `${DL}textures/tex.png` } } } } } });
    if (url.startsWith(DL)) return new Response(new Uint8Array(await readFile(path.join(FIXTURE, url.slice(DL.length)))));
    return new Response("no", { status: 404 });
  },
};

describe("get_model in the real box", () => {
  let root = "", workDir = "", filmDir = "";
  const box = () => selectBox({}, root);

  beforeAll(async () => {
    await assertDockerUp();
    await dockerOk(["build", "-q", "-f", "infra/Dockerfile.box", "-t", "aistudio-box:dev", "."], 600_000);
    await dockerOk(["build", "-q", "-f", "infra/Dockerfile.egress-proxy", "-t", "aistudio-egress-proxy:dev", "."], 600_000);
    const tmp = await realpath(await mkdtemp(path.join(tmpdir(), "modelslim-")));
    root = path.join(tmp, "data");
    workDir = path.join(tmp, "work");
    filmDir = path.join(tmp, "films", "v", "mango");
    await mkdir(boxDir(root, ID), { recursive: true });
    await mkdir(path.join(workDir, "film"), { recursive: true });
    await mkdir(filmDir, { recursive: true });
    await box().start(ID, signal);
  }, 900_000);

  afterAll(async () => {
    await box().stop(ID);
    if (root) await rm(path.dirname(root), { recursive: true, force: true });
  });

  it("slims a real model in the box into one GLB under the limits", async () => {
    const logs: string[] = [];
    const tools = modelTools({ box: box(), videoId: ID, root, workDir, filmDir, signal, sources, cache: modelCache(root), log: (l) => logs.push(l) });
    const run = async (name: string, args: unknown) => (await tools.find((t) => t.name === name)!.run(args)).map((c) => (c.type === "text" ? c.text : "")).join("");
    expect(await run("find_model", { what: "triangle" })).toContain("polyhaven:Fixture_Tri");
    const out = await run("get_model", { id: "polyhaven:Fixture_Tri" });
    expect(out).toMatch(/2 × 1 × 0 m/);
    const placed = await readFile(path.join(workDir, "film", "assets", "models", "polyhaven-Fixture_Tri.glb"));
    const facts = glbFacts(placed);
    expect(facts).toMatchObject({ outside: [], decoders: [], triangles: 1 });
    expect((await modelsUsed(filmDir))[0]).toMatchObject({ id: "polyhaven:Fixture_Tri", licence: "CC0", author: "Test Maker" });
    expect(logs).toContain("subject model: Fixture Triangle (polyhaven)");
  }, 600_000);
});
