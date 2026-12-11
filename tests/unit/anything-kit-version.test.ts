import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StageContext } from "@/server/core/stage-handler";
import { anythingRenderer, kitDirs, kitVersionOf } from "@/server/mango/anything-renderer";
import { seedsFor } from "@/server/mango/seeds";
import { newFilmState } from "@/server/mango/steps";

const ID = "01890000-0000-7000-8000-000000000002";
const ctx = { log: () => {} } as unknown as StageContext;
const brief = { topic: "wells", size: "720x1280" as const, seconds: [30, 60] as [number, number], lang: "en" as const };
let root = "", film = "";

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "kitv-")));
  film = path.join(root, "videos", ID, "mango");
  mkdirSync(path.join(film, "voice"), { recursive: true });
  writeFileSync(path.join(film, "lines.json"), JSON.stringify([{ id: "l1", text: "A lift stops." }]));
  writeFileSync(path.join(film, "voice", "dur.json"), JSON.stringify({ l1: 1.5 }));
  writeFileSync(path.join(film, "voice", "words.json"), "{}");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const lay = (kitVersion: 1 | 2) =>
  anythingRenderer({
    root, helper: null, runner: {} as never, kitVersion,
    inner: {
      run: async () => {
        writeFileSync(path.join(film, "events.json"), JSON.stringify({ dur: 4, ev: [{ type: "line", id: "l1", t: 0.5 }] }));
        return { where: "gpu" as const, files: [], code: 0, lines: [] };
      },
      finish: async () => ({ finalPath: "", mixPath: "" }),
    },
  }).run(ctx, { videoId: ID, size: "720x1280", job: { kind: "events" } });

describe("each Anything in 3D film keeps the kit it started with", () => {
  it("newFilmState sets kit 2 for anything-3d only", () => {
    expect(newFilmState({ ...brief, style: "anything-3d" }).kit).toBe(2);
    expect(newFilmState({ ...brief, style: "whiteboard" }).kit).toBeUndefined();
  });

  it("an old film (no kit) and a language version follow the main film", () => {
    expect(kitVersionOf({}, null)).toBe(1);
    expect(kitVersionOf({ kit: 2 }, null)).toBe(2);
    expect(kitVersionOf({ kit: 2 }, {})).toBe(1);
    expect(kitVersionOf({}, { kit: 2 })).toBe(2);
  });

  it("lay copies kit-v1 files for an old film and kit 2 files for a new one", async () => {
    await lay(1);
    expect(readFileSync(path.join(film, "app", "real.js"))).toEqual(readFileSync(path.join(kitDirs(1).kit, "real.js")));
    await lay(2);
    expect(readFileSync(path.join(film, "app", "real.js"))).toEqual(readFileSync(path.join(kitDirs(2).kit, "real.js")));
    expect(kitDirs(1).kit).not.toBe(kitDirs(2).kit);
  });

  it("seeds give an old film the v1 guide and kit", async () => {
    const scratch = path.join(root, "scratch");
    const seeds = await seedsFor("film", scratch, "anything-3d", undefined, 1);
    const dir = (to: string) => (seeds.refDirs ?? []).find((d) => d.to === to)!.from;
    expect(readFileSync(path.join(dir("style"), "STYLE.md"))).toEqual(readFileSync(kitDirs(1).guide));
    expect(readFileSync(path.join(dir("kit"), "real.js"))).toEqual(readFileSync(path.join(kitDirs(1).kit, "real.js")));
  });

  it("lay and seeds give kit 2 films parts.js, action.js and labels.js, and kit 1 films neither", async () => {
    await lay(2);
    for (const f of ["parts.js", "action.js", "labels.js"]) expect(existsSync(path.join(film, "app", f)), f).toBe(true);
    await lay(1);
    for (const f of ["parts.js", "action.js", "labels.js"]) expect(existsSync(path.join(film, "app", f)), f).toBe(false);
    const seeds = await seedsFor("film", path.join(root, "s2"), "anything-3d", undefined, 2);
    const kit = (seeds.refDirs ?? []).find((d) => d.to === "kit")!.from;
    for (const f of ["parts.js", "action.js", "labels.js"]) expect(existsSync(path.join(kit, f)), f).toBe(true);
  });
});

