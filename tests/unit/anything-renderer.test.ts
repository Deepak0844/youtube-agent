import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StageContext } from "@/server/core/stage-handler";
import { anythingRenderer } from "@/server/mango/anything-renderer";
import type { MangoRequest } from "@/server/mango/jobs";

const ID = "01890000-0000-7000-8000-000000000001";
const ctx = { log: () => {} } as unknown as StageContext;
let root = "", film = "";
let jobs: string[] = [];
let said: unknown;

const put = (rel: string, body: unknown) => {
  mkdirSync(path.dirname(path.join(film, rel)), { recursive: true });
  writeFileSync(path.join(film, rel), JSON.stringify(body));
};
const read = (rel: string) => JSON.parse(readFileSync(path.join(film, rel), "utf8"));
const draw = (kind: "events" | "stills") =>
  anythingRenderer({
    root, helper: null, runner: {} as never,
    inner: {
      run: async (_c: StageContext, req: MangoRequest) => {
        jobs.push(req.job.kind);
        if (req.job.kind === "events") put("events.json", said);
        return { where: "gpu" as const, files: [], code: 0, lines: [] };
      },
      finish: async () => ({ finalPath: "", mixPath: "" }),
    },
  }).run(ctx, { videoId: ID, size: "720x1280", job: kind === "events" ? { kind } : { kind, times: [1] } });

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "anyr-")));
  film = path.join(root, "videos", ID, "mango");
  mkdirSync(film, { recursive: true });
  put("lines.json", [{ id: "l1", text: "A lift stops." }]);
  put("voice/dur.json", { l1: 1.5 });
  put("voice/words.json", {});
  jobs = [];
  said = { dur: 4, ev: [{ type: "line", id: "l1", t: 0.5 }, { type: "pop", t: 1 }] };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("anythingRenderer", () => {
  it("puts the app's own captions code and models in place, over whatever was there", async () => {
    mkdirSync(path.join(film, "app"));
    symlinkSync(path.join(root, "videos"), path.join(film, "app", "models"));
    put("app/captions.js", "not ours");
    await draw("events");
    expect(readFileSync(path.join(film, "app", "captions.js"), "utf8")).toContain("drawCaption");
    expect(lstatSync(path.join(film, "app", "models")).isDirectory()).toBe(true);
    expect(existsSync(path.join(film, "app", "catalog.json"))).toBe(true);
  });

  it("puts the real-look kit and its sky and textures in place, over a stale copy", async () => {
    put("app/real.js", "stale");
    await draw("events");
    expect(readFileSync(path.join(film, "app", "real.js"), "utf8")).toContain("export async function stage");
    expect(readFileSync(path.join(film, "app", "sets.js"), "utf8")).toContain("export function room");
    for (const f of ["sky.hdr", "metal_d.jpg", "wood_n.jpg", "concrete_d.jpg"]) expect(existsSync(path.join(film, "app", "kit", "assets", f)), f).toBe(true);
  });

  it("makes one-word captions and subtitle cues from the line starts", async () => {
    await draw("events");
    expect(read("words.json").map((w: { text: string }) => w.text)).toEqual(["A", "lift", "stops."]);
    expect(read("cues.json")).toEqual([{ t0: 0.5, t1: 2, text: "A lift stops." }]);
    expect(read("events.json")).toEqual({ dur: 4, ev: [{ type: "pop", t: 1 }], lines: { l1: 0.5 }, texts: [] });
  });

  it("keeps the part names the page gave through label(), for a language version to translate", async () => {
    said = { dur: 4, ev: [{ type: "line", id: "l1", t: 0.5 }], labels: { drum: "Drum", chute: "Chute" } };
    await draw("events");
    expect(read("events.json").texts).toEqual([{ id: "drum", text: "Drum" }, { id: "chute", text: "Chute" }]);
  });

  it("refuses part names that are not short words by a plain id", async () => {
    said = { dur: 4, ev: [{ type: "line", id: "l1", t: 0.5 }], labels: { "Bad Id": "Drum" } };
    await expect(draw("events")).rejects.toThrow(/label/);
  });

  it("asks the page for its times before any other job", async () => {
    await draw("stills");
    expect(jobs).toEqual(["events", "stills"]);
  });

  it("says to give LINES when the page says no line starts", async () => {
    said = { dur: 4, ev: [] };
    await expect(draw("events")).rejects.toThrow(/LINES/);
  });

  it("replaces mix.py with the app's voice mix before the sound is joined", async () => {
    writeFileSync(path.join(film, "mix.py"), "the model wrote this");
    const made = anythingRenderer({
      root, helper: null, runner: {} as never,
      inner: { run: async () => ({ where: "gpu", files: [], code: 0, lines: [] }), finish: async () => ({ finalPath: "f", mixPath: "m" }) },
    });
    await made.finish(ctx, ID, { fps: 24, grain: 0 });
    const mix = readFileSync(path.join(film, "mix.py"), "utf8");
    expect(mix).toContain("voice is silent");
    expect(mix).toContain("bed.py");
    expect(mix).not.toContain("the model wrote this");
  });

  it("rejects when a voice line runs past window.DUR", async () => {
    said = { dur: 4, ev: [{ type: "line", id: "l1", t: 3 }] };
    await expect(draw("events")).rejects.toThrow(/after DUR 4s/);
  });
});
