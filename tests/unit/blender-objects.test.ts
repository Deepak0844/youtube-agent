import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StageContext } from "@/server/core/stage-handler";
import { createFilmProgress } from "@/server/core/film-view";
import type { BlenderRequest } from "@/server/mango/blender-jobs";
import { blenderRenderer } from "@/server/mango/blender-renderer";
import { PROMPTS } from "@/server/mango/prompts";
import type { Helper } from "@/server/mango/renderer";
import { seedsFor } from "@/server/mango/seeds";
import { buildsObjects, filmTools, type FilmToolDeps } from "@/server/mango/tools";
import type { ContainerRunner } from "@/server/providers/renderer/container-runner";

// How a 3D film's AI builds a thing the library does not have: the tool, what it refuses, and what the AI is told.

const ID = "01890f3e-1111-7222-8333-123456789abc";
let root: string;
let film: string;
let work: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "bo-")));
  film = path.join(root, "videos", ID, "mango");
  work = path.join(root, "work");
  mkdirSync(film, { recursive: true });
  mkdirSync(path.join(work, "film"), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ctx = () => ({ attemptDir: root, signal: new AbortController().signal, claim: { stageRunId: "r" }, log: () => undefined }) as unknown as StageContext;
const write = (name: string) => writeFileSync(path.join(work, "film", `obj_${name}.py`), "x");
const kept = (body: unknown) => {
  mkdirSync(path.join(film, "kept3d"), { recursive: true });
  writeFileSync(path.join(film, "kept3d", "catalog.json"), JSON.stringify(body));
  writeFileSync(path.join(film, "kept3d", "crane.jpg"), "PICTURE");
};

function tools(o: { maxPictures?: number; object?: boolean; fail?: string } = {}) {
  const asked: string[] = [];
  const scaled: string[] = [];
  const object = async (name: string) => {
    asked.push(name);
    expect(existsSync(path.join(film, `obj_${name}.py`))).toBe(true); // the film's files were copied first
    mkdirSync(path.join(film, "objects3d"), { recursive: true });
    writeFileSync(path.join(film, "objects3d", `${name}.jpg`), "BIG");
    writeFileSync(path.join(film, "objects3d", `${name}.json`), JSON.stringify({ size: [2.5, 4.8, 4.1], colours: [], wheels: true, swing: null }));
  };
  const list = filmTools({
    ctx: ctx(), videoId: ID, filmDir: film, workDir: work, size: "1080x1920", three: true, maxPictures: o.maxPictures ?? 10,
    renderer: {} as FilmToolDeps["renderer"],
    ffmpeg: async (args) => { scaled.push(args.join(" ")); writeFileSync(args.at(-1)!, "SMALL"); return ""; },
    ...(o.object !== false && { object }),
  });
  const tool = list.find((t) => t.name === "object_check");
  const check = (name: unknown) => tool!.run({ name }) as Promise<Array<{ type: string; text?: string; data?: string }>>;
  return { list, tool, check, asked, scaled };
}

describe("the object_check tool", () => {
  it("is offered to a 3D film's drawing steps only", () => {
    expect((["look", "build", "fix", "treatment"] as const).map((s) => buildsObjects(true, s))).toEqual([true, true, true, false]);
    expect((["look", "build", "fix"] as const).map((s) => buildsObjects(false, s))).toEqual([false, false, false]);
    expect(tools({ object: false }).tool).toBeUndefined();
    expect(tools().tool).toBeDefined();
  });

  it("draws the object and shows it 810 wide, with its size", async () => {
    write("crane");
    const t = tools();
    const out = await t.check("crane");
    expect(t.asked).toEqual(["crane"]);
    expect(t.scaled[0]).toContain("scale=810:-2");
    expect(out[0]!.text).toMatch(/crane.*2\.5 x 4\.8 x 4\.1 m/);
    expect(out[0]!.text).toMatch(/Pictures left in this run: 9/);
    expect(Buffer.from(out[1]!.data!, "base64").toString()).toBe("SMALL");
  });

  it("counts against the run's pictures", async () => {
    write("crane");
    const t = tools({ maxPictures: 1 });
    await t.check("crane");
    await expect(t.check("crane")).rejects.toThrow(/0 left/);
    expect(t.asked).toEqual(["crane"]);
  });

  it("refuses a third check of one object", async () => {
    write("crane");
    write("roller");
    const t = tools();
    await t.check("crane");
    await t.check("crane");
    await expect(t.check("crane")).rejects.toThrow(/twice/);
    await t.check("roller");
    expect(t.asked).toEqual(["crane", "crane", "roller"]);
  });

  it("refuses a third object file", async () => {
    for (const n of ["crane", "roller", "digger"]) write(n);
    const t = tools();
    await expect(t.check("digger")).rejects.toThrow(/at most 2/);
    expect(t.asked).toEqual([]);
  });

  it("refuses a name the owner's kept objects already use", async () => {
    write("crane");
    kept({ crane: {} });
    const t = tools();
    await expect(t.check("crane")).rejects.toThrow(/already.*kit\.add\("crane"\)/);
    expect(t.asked).toEqual([]);
  });

  it("asks for the file first, and takes a plain name only", async () => {
    const t = tools();
    await expect(t.check("crane")).rejects.toThrow(/Write film\/obj_crane\.py first/);
    for (const bad of ["../x", "Crane", 3, undefined]) await expect(t.check(bad)).rejects.toThrow(/small letters/);
    expect(t.asked).toEqual([]);
  });

  it("moves the film's progress line", () => {
    const seen: string[] = [];
    createFilmProgress((_, note) => seen.push(note)).tool("object_check");
    expect(seen).toEqual(["Checking a new object"]);
  });
});

describe("the renderer's object job", () => {
  const helper = (asked: BlenderRequest["job"][], end: { code: number; line?: string }): Helper => ({
    health: async () => ({ gpu: "gpu", renderer: "x", missing: [], blender: { ok: true, version: "5.3.0", reason: "" } }),
    run: async (req, on) => {
      asked.push((req as BlenderRequest).job);
      if (end.line) on({ t: "line", s: end.line });
      return { code: end.code, timedOut: false };
    },
  });
  const make = (h: Helper) => blenderRenderer({ root, helper: h, runner: {} as ContainerRunner });

  it("sends b_object for the film", async () => {
    const asked: BlenderRequest["job"][] = [];
    await make(helper(asked, { code: 0 })).object(ctx(), ID, "crane");
    expect(asked).toEqual([{ kind: "b_object", name: "crane" }]);
  });

  it("passes on why an object was refused, in the helper's words", async () => {
    await expect(make(helper([], { code: 1, line: "FILM ERROR: obj_crane.py: it has too many triangles." })).object(ctx(), ID, "crane")).rejects.toThrow(/too many triangles/);
  });
});

describe("what the AI reads", () => {
  const seeded = async () => {
    const scratch = mkdtempSync(path.join(tmpdir(), "seed-"));
    const seeds = await seedsFor("film", scratch, "blender-3d", film);
    const world = seeds.refDirs!.find((r) => r.to === "world")!.from;
    return { world, scratch, catalog: JSON.parse(readFileSync(path.join(world, "catalog.json"), "utf8")) as { objects: Record<string, { group: string }> } };
  };

  it("has the film's kept objects in the catalogue, with their pictures, ours winning on a name", async () => {
    kept({ crane: { group: "mine", file: "../mine/crane.glb" }, auto: { group: "mine" } });
    const s = await seeded();
    expect(s.catalog.objects.crane!.group).toBe("mine");
    expect(s.catalog.objects.auto!.group).toBe("vehicles");
    expect(readFileSync(path.join(s.world, "mine", "crane.jpg"), "utf8")).toBe("PICTURE");
    rmSync(s.scratch, { recursive: true, force: true });
  });

  it("has our catalogue alone when the film kept nothing", async () => {
    const s = await seeded();
    const ours = JSON.parse(readFileSync("engine-kit/cartoon-world/catalog.json", "utf8")) as { pieces: Record<string, { what: string; kit: string; guide: string }> };
    // a ready piece's insides are the drawers' business: the AI keeps what, kit and guide
    ours.pieces = Object.fromEntries(Object.entries(ours.pieces).map(([n, { what, kit, guide }]) => [n, { what, kit, guide }]));
    expect(s.catalog).toEqual(ours);
    rmSync(s.scratch, { recursive: true, force: true });
  });

  it("is told how to build a missing object and check it", () => {
    const guide = readFileSync("engine-kit/blender/guides/TECHNIQUE.md", "utf8");
    for (const need of ["### A thing we do not have", "object_check", "film/obj_<name>.py", "INFO", "def make(kit)", "wheel_", "open_", "main_", "At most 2"]) expect(guide).toContain(need);
    expect(guide).toMatch(/Never an animal, a person or a whole place/);
    expect(PROMPTS.here("blender-3d")).toContain("A thing we do not have");
    expect(PROMPTS.here("blender-3d")).toContain("object_check");
    expect(readFileSync("engine-kit/blender/style/STYLE.md", "utf8")).toContain("A thing we do not have");
    expect(PROMPTS.here("whiteboard")).not.toContain("object_check");
  });
});
