import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { keepObject, listKept, removeKept, snapshotKept } from "@/server/storage/model-library";

// The owner's kept objects: what may enter the library, and the copy each film takes of it.

const ID = "01890f3e-1111-7222-8333-123456789abc";
const GLB = readFileSync("engine-kit/cartoon-world/models/cone.glb");
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const INFO = { size: [0.4, 0.4, 0.6], colours: ["F2B21F"], wheels: false, swing: null };

let root: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "ml-")));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** What the render step leaves in a video's folder for one new object. */
function built(name: string, o: { glb?: Buffer; jpg?: Buffer; info?: unknown; video?: string } = {}) {
  const dir = path.join(root, "videos", o.video ?? ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `object-${name}.glb`), o.glb ?? GLB);
  writeFileSync(path.join(dir, `object-${name}.jpg`), o.jpg ?? JPG);
  writeFileSync(path.join(dir, `object-${name}.json`), JSON.stringify(o.info ?? INFO));
}
const keep = (name: string, made = [name], video = ID) => keepObject(root, video, name, made);
const lib = (...p: string[]) => path.join(root, "assets", "library3d", ...p);
const names = async () => (await listKept(root)).map((k) => k.name).sort();

describe("keeping an object", () => {
  it("copies the checked files and lists it", async () => {
    built("crane");
    expect(await keep("crane")).toEqual({ ok: true });
    expect(await listKept(root)).toEqual([{ name: "crane", info: INFO, videoId: ID, at: expect.stringMatching(/^\d{4}-/) }]);
    expect(readFileSync(lib("crane.glb"))).toEqual(GLB);
    expect(readFileSync(lib("crane.jpg"))).toEqual(JPG);
    expect(readdirSync(lib()).sort()).toEqual(["catalog.json", "crane.glb", "crane.jpg"]); // no temporary file stays
  });

  it("has nothing to list before anything is kept", async () => {
    expect(await listKept(root)).toEqual([]);
  });

  it("refuses a name that is taken, also from another video", async () => {
    built("crane");
    await keep("crane");
    expect(await keep("crane")).toMatchObject({ ok: false, error: expect.stringMatching(/taken|already/) });
    const other = ID.replace("1111", "2222");
    built("crane", { video: other });
    expect(await keep("crane", ["crane"], other)).toMatchObject({ ok: false });
    expect(await listKept(root)).toHaveLength(1);
  });

  it.each(["auto", "hero"])("refuses our own name %s", async (name) => {
    built(name);
    expect(await keep(name)).toMatchObject({ ok: false, error: expect.stringMatching(/our own/) });
    expect(await names()).toEqual([]);
  });

  it.each(["../crane", "Crane", "a"])("refuses the name %s", async (name) => {
    expect(await keep(name)).toMatchObject({ ok: false });
    expect(existsSync(lib())).toBe(false);
  });

  it("refuses a name the latest render did not make, even with files left from an earlier one", async () => {
    built("crane");
    expect(await keep("crane", ["roller"])).toMatchObject({ ok: false });
    expect(await names()).toEqual([]);
  });

  it("refuses missing files", async () => {
    expect(await keep("crane")).toMatchObject({ ok: false });
  });

  it.each([
    ["a bad model", { glb: Buffer.from("not a model file") }],
    ["bad facts", { info: { ...INFO, size: [99, 1, 1] } }],
    ["a picture that is none", { jpg: Buffer.from("<svg/>") }],
    ["a huge picture", { jpg: Buffer.concat([JPG, Buffer.alloc(3 * 1024 * 1024)]) }],
  ])("refuses %s and copies nothing", async (_, o) => {
    built("crane", o);
    expect(await keep("crane")).toMatchObject({ ok: false });
    expect(await names()).toEqual([]);
    expect(existsSync(lib("crane.glb"))).toBe(false);
  });

  it("refuses a linked file", async () => {
    built("crane");
    const glb = path.join(root, "videos", ID, "object-crane.glb");
    rmSync(glb);
    symlinkSync(path.resolve("engine-kit/cartoon-world/models/cone.glb"), glb);
    expect(await keep("crane")).toMatchObject({ ok: false });
  });

  it("refuses what would take the library over 25 MB", async () => {
    built("crane");
    await keep("crane");
    truncateSync(lib("crane.glb"), 25 * 1024 * 1024);
    built("roller");
    expect(await keep("roller")).toMatchObject({ ok: false, error: expect.stringMatching(/25 MB/) });
  });

  it("keeps both of two asked at once", async () => {
    built("crane");
    built("roller");
    expect(await Promise.all([keep("crane"), keep("roller")])).toEqual([{ ok: true }, { ok: true }]);
    expect(await names()).toEqual(["crane", "roller"]);
  });

  it("keeps one of the same name asked twice at once", async () => {
    built("crane");
    expect((await Promise.all([keep("crane"), keep("crane")])).map((r) => r.ok).sort()).toEqual([false, true]);
  });

  it("refuses when the files may have been replaced while they were read", async () => {
    built("crane");
    expect(await keepObject(root, ID, "crane", ["crane"], async () => false)).toMatchObject({ ok: false, error: expect.stringMatching(/made again/) });
    expect(await names()).toEqual([]);
  });

  it("does not write over a list it cannot read", async () => {
    built("crane");
    mkdirSync(lib(), { recursive: true });
    writeFileSync(lib("catalog.json"), "{broken");
    expect(await keep("crane")).toMatchObject({ ok: false });
    expect(readFileSync(lib("catalog.json"), "utf8")).toBe("{broken");
  });
});

describe("removing", () => {
  it("takes the entry and its files away", async () => {
    built("crane");
    await keep("crane");
    expect(await removeKept(root, "crane")).toBe(true);
    expect(await names()).toEqual([]);
    expect(readdirSync(lib())).toEqual(["catalog.json"]);
    expect(await removeKept(root, "crane")).toBe(false);
    expect(await removeKept(root, "../../videos")).toBe(false);
  });
});

describe("the film's own copy", () => {
  const film = () => path.join(root, "videos", ID, "mango");
  const snap = (...p: string[]) => path.join(film(), "kept3d", ...p);
  const list = () => JSON.parse(readFileSync(snap("catalog.json"), "utf8")) as Record<string, unknown>;

  it("holds the kept objects as the box reads them", async () => {
    built("crane", { info: { ...INFO, swing: { axis: "x", closed: 0, open: -35, hinge: [0, 1, 2] } } });
    await keep("crane");
    await snapshotKept(root, film());
    expect(list()).toEqual({ crane: { group: "mine", file: "../mine/crane.glb", size: INFO.size, colours: INFO.colours, wheels: false, opens: true, reaches: false, swing: { axis: "x", closed: 0, open: -35, hinge: [0, 1, 2] } } });
    expect(readdirSync(snap()).sort()).toEqual(["catalog.json", "crane.glb", "crane.jpg"]);
  });

  it("is taken once: a later keep or remove does not change it", async () => {
    built("crane");
    await keep("crane");
    await snapshotKept(root, film());
    await removeKept(root, "crane");
    built("roller");
    await keep("roller");
    await snapshotKept(root, film());
    expect(Object.keys(list())).toEqual(["crane"]);
    expect(readFileSync(snap("crane.glb"))).toEqual(GLB);
  });

  it("is empty, and fixed so, when nothing is kept yet", async () => {
    await snapshotKept(root, film());
    expect(list()).toEqual({});
    built("crane");
    await keep("crane");
    await snapshotKept(root, film());
    expect(list()).toEqual({});
  });

  it("is taken once even when two ask at the same moment", async () => {
    built("crane");
    await keep("crane");
    await Promise.all([snapshotKept(root, film()), snapshotKept(root, film())]);
    expect(Object.keys(list())).toEqual(["crane"]);
    expect(readdirSync(film())).toEqual(["kept3d"]);
  });

  it("leaves out an entry whose files are gone", async () => {
    built("crane");
    built("roller");
    await keep("crane");
    await keep("roller");
    rmSync(lib("crane.glb"));
    await snapshotKept(root, film());
    expect(Object.keys(list())).toEqual(["roller"]);
    expect(readdirSync(film())).toEqual(["kept3d"]); // no half-made folder stays
  });
});
