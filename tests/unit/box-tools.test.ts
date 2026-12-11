import { link, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { boxDir } from "@/server/box/box";
import type { Box, BoxResult } from "@/server/box/plan";
import { boxTools } from "@/server/box/tools";
import { defaultEngineRoot } from "@/server/engine/workspace";

const ID = "01890000-0000-7000-8000-000000000001";
const MB = 1024 * 1024;
let root = "", box = "", workDir = "";
let log: string[] = [];
let result: BoxResult = { code: 0, output: "hi\n", timedOut: false };

const fake: Box = {
  start: async () => {}, stop: async () => {}, sweep: async () => {}, hosts: async () => [],
  run: async (_id, command) => { log.push(`run ${command}`); return result; },
  pause: async () => { log.push("pause"); },
};

beforeEach(async () => {
  const tmp = await realpath(await mkdtemp(path.join(tmpdir(), "boxtools-")));
  root = path.join(tmp, "data");
  workDir = path.join(tmp, "work");
  box = boxDir(root, ID);
  await mkdir(box, { recursive: true });
  await mkdir(path.join(workDir, "film"), { recursive: true });
  log = [];
  result = { code: 0, output: "hi\n", timedOut: false };
});

const call = async (name: string, args: unknown): Promise<string> => {
  const tool = boxTools({ box: fake, videoId: ID, root, workDir, signal: new AbortController().signal }).find((t) => t.name === name)!;
  return (await tool.run(args)).map((c) => (c.type === "text" ? c.text : "")).join("");
};
const assets = () => readdir(path.join(workDir, "film", "assets")).catch(() => [] as string[]);
const sized = async (file: string, bytes: number) => { await writeFile(file, ""); await truncate(file, bytes); };

describe("run", () => {
  it("gives the exit code and output", async () => {
    expect(await call("run", { command: "echo hi" })).toBe("exit code 0\nhi\n");
  });
  it("says when the command ran out of time or filled the disk", async () => {
    result = { code: 124, output: "", timedOut: true };
    expect(await call("run", { command: "x" })).toMatch(/stopped after 600 seconds/);
    result = { code: 137, output: "", timedOut: false, killed: "disk" };
    expect(await call("run", { command: "x" })).toMatch(/more than 2 GB/);
  });
  it("refuses an empty or huge command", async () => {
    await expect(call("run", { command: "" })).rejects.toThrow();
    await expect(call("run", { command: "x".repeat(20_001) })).rejects.toThrow();
    expect(log).toEqual([]);
  });
});

describe("box_get", () => {
  const get = (from: string, to = "car.hdr") => call("box_get", { from, to });

  it("copies a file into film/assets while the box is paused", async () => {
    await writeFile(path.join(box, "car.hdr"), "model");
    expect(await get("car.hdr")).toMatch(/film\/assets\/car\.hdr/);
    expect(await readFile(path.join(workDir, "film", "assets", "car.hdr"), "utf8")).toBe("model");
    expect(log).toEqual(["pause"]);
  });

  it("refuses links, the file itself or a folder on the way, with the box paused", async () => {
    await writeFile(path.join(root, "secret.hdr"), "key");
    await symlink(path.join(root, "secret.hdr"), path.join(box, "a.hdr"));
    await symlink(root, path.join(box, "dir"));
    await expect(get("a.hdr")).rejects.toThrow(/a\.hdr/);
    await expect(get("dir/secret.hdr")).rejects.toThrow(/dir\/secret\.hdr/);
    expect(await assets()).toEqual([]);
    expect(log).toEqual(["pause", "pause"]);
  });

  it("refuses a path out of the box or out of assets, and a type not allowed", async () => {
    await writeFile(path.join(box, "car.hdr"), "model");
    await writeFile(path.join(box, "x.sh"), "x");
    await expect(get("../../../secret.hdr")).rejects.toThrow();
    await expect(get("car.hdr", "../car.hdr")).rejects.toThrow();
    await expect(get("car.hdr", ".claude/settings.json")).rejects.toThrow();
    await expect(get("x.sh", "x.sh")).rejects.toThrow(/x\.sh/);
    expect(await readdir(path.join(workDir, "film"))).toEqual([]);
  });

  it("refuses a file over 50 MB and more than 150 MB of assets, naming the file", async () => {
    await sized(path.join(box, "big.hdr"), 50 * MB + 1);
    await expect(get("big.hdr", "big.hdr")).rejects.toThrow(/big\.hdr.*50 MB/);
    await mkdir(path.join(workDir, "film", "assets"), { recursive: true });
    for (const n of ["1.hdr", "2.hdr", "3.hdr"]) await sized(path.join(workDir, "film", "assets", n), 49 * MB);
    await sized(path.join(box, "last.hdr"), 4 * MB);
    await expect(get("last.hdr", "last.hdr")).rejects.toThrow(/150 MB/);
    expect(await assets()).toHaveLength(3);
  });
});

it("refuses a hard link, which could point at a file outside the box", async () => {
  await writeFile(path.join(root, "secret.hdr"), "key");
  await link(path.join(root, "secret.hdr"), path.join(box, "a.hdr"));
  await expect(call("box_get", { from: "a.hdr", to: "a.hdr" })).rejects.toThrow(/a\.hdr/);
});

it("two tool sets for one film take turns", async () => {
  const order: string[] = [];
  const slow: Box = { ...fake, run: async (_id, c) => { order.push(`start ${c}`); await new Promise((r) => setTimeout(r, 20)); order.push(`end ${c}`); return result; } };
  const run = (command: string) => boxTools({ box: slow, videoId: ID, root, workDir, signal: new AbortController().signal }).find((t) => t.name === "run")!.run({ command });
  await Promise.all([run("a"), run("b")]);
  expect(order).toEqual(["start a", "end a", "start b", "end b"]);
});

describe("box_put", () => {
  it("copies a film file into the box, never through a link the box planted", async () => {
    await writeFile(path.join(workDir, "film", "scene.js"), "code");
    await call("box_put", { from: "scene.js", to: "in/scene.js" });
    expect(await readFile(path.join(box, "in", "scene.js"), "utf8")).toBe("code");
    await rm(path.join(box, "in"), { recursive: true });
    await symlink(root, path.join(box, "in"));
    await expect(call("box_put", { from: "scene.js", to: "in/scene.js" })).rejects.toThrow();
    expect(await readdir(root)).toEqual(["videos"]);
  });
});

it("keeps the box folder away from the AI program's folders", () => {
  const engine = defaultEngineRoot();
  const dir = boxDir("/data", ID);
  expect(engine.startsWith(dir) || dir.startsWith(engine)).toBe(false);
});

describe("box_get and 3D models", () => {
  it("box_get refuses a .glb", async () => {
    await writeFile(path.join(box, "truck.glb"), "glTF");
    for (const to of ["truck.glb", "models/truck.GLTF", "truck.bin"]) await expect(call("box_get", { from: "truck.glb", to }), to).rejects.toThrow(/get_model/);
    expect(await assets()).toEqual([]);
    expect(log).toEqual([]);
  });
});

describe("box_get and renamed 3D models", () => {
  it("box_get refuses a model renamed to a picture", async () => {
    await writeFile(path.join(box, "truck.png"), Buffer.concat([Buffer.from("glTF"), Buffer.alloc(16)]));
    await writeFile(path.join(box, "truck.jpg"), ` {"buffers": [{"uri": "data:,${"A".repeat(8000)}"}], "asset": {"version": "2.0"}}`);
    for (const from of ["truck.png", "truck.jpg"]) await expect(call("box_get", { from, to: from }), from).rejects.toThrow(/get_model/);
    expect(await assets()).toEqual([]);
  });
});
