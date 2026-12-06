import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { animiTools, type AnimiToolDeps } from "@/server/animi/tools";
import type { StageContext } from "@/server/core/stage-handler";
import { ToolMessage } from "@/server/engine/mcp/protocol";
import type { ContainerRunner } from "@/server/providers/renderer/container-runner";
import type { RenderRequest } from "@/server/render/render-job";

// The AI's two hands for a stop-motion film: the fixed tools (run in the container; a fake plays it) and looking at pictures
// (real ffmpeg).
let root: string;
let work: string;
let film: string;
let seen: RenderRequest[];
let staged: string[];
let result: { code: number | null; tail: string[] };
let act: (req: RenderRequest) => void;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "animi-tools-")));
  work = path.join(root, "work");
  film = path.join(root, "videos", "v1", "mango");
  mkdirSync(path.join(work, "film", "src"), { recursive: true });
  mkdirSync(film, { recursive: true });
  mkdirSync(path.join(root, "attempt"));
  seen = [];
  staged = [];
  result = { code: 0, tail: ["ok line"] };
  act = () => undefined;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ctx = (): StageContext => ({ attemptDir: path.join(root, "attempt"), signal: new AbortController().signal, claim: { stageRunId: "r1" }, config: { render: { timeoutS: 600, cpus: 2, memoryMb: 3000, pids: 512 } } }) as unknown as StageContext;
const runner: ContainerRunner = {
  async run(_c, req) {
    seen.push(req);
    staged = ["src/hero.png", "tools/film.py"].filter((f) => existsSync(path.join(req.inDir, f)));
    mkdirSync(path.join(req.outDir, "film"), { recursive: true });
    act(req);
    return { r: { code: result.code, signal: null, timedOut: false, truncated: false, aborted: false }, tail: result.tail } as never;
  },
  info: async () => ({}) as never, list: async () => [], remove: async () => undefined,
};
const ffmpeg: AnimiToolDeps["ffmpeg"] = async (args) => execFileSync("ffmpeg", ["-nostdin", "-hide_banner", ...args], { encoding: "utf8" });
const tools = (over: Partial<AnimiToolDeps> = {}) => {
  const t = animiTools({ ctx: ctx(), runner, workDir: work, filmDir: film, ffmpeg, ...over });
  return { animi: t.find((x) => x.name === "animi")!, look: t.find((x) => x.name === "look")! };
};
const put = (f: string, body: string | Buffer) => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, body); };
const alphaPng = (to: string) => execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red@0.5:s=64x48,format=rgba", "-frames:v", "1", to]);

describe("animi tool", () => {
  it("offers the fixed tools as its schema, and refuses anything else with a short sentence", async () => {
    const { animi } = tools();
    expect(JSON.stringify(animi.inputSchema)).toContain("selfcheck");
    for (const bad of [{ tool: "sh", cmd: "id" }, { tool: "lint", x: 1 }, {}, null, "lint"]) await expect(animi.run(bad)).rejects.toBeInstanceOf(ToolMessage);
    expect(seen).toHaveLength(0);
  });
  it("copies what the AI wrote to the film's folder first, then runs the tool and reports what it printed", async () => {
    put(path.join(work, "film", "src", "hero.png"), "png");
    put(path.join(work, "film", "tools", "film.py"), "# mine");
    result = { code: 0, tail: ["lint: OK", "shot list: work/shots.json"] };
    act = (req) => put(path.join(req.outDir, "film", "work", "shots.json"), "{}");
    const { animi } = tools();
    const out = (await animi.run({ tool: "lint" })) as Array<{ text: string }>;
    expect(staged).toEqual(["src/hero.png", "tools/film.py"]);
    expect(seen[0]).toMatchObject({ kind: "mango-animi", animi: { tool: "lint" } });
    expect(out[0]!.text).toContain("lint done.");
    expect(out[0]!.text).toContain("lint: OK");
    expect(out[0]!.text).toContain("work/shots.json");
    expect(readFileSync(path.join(film, "work", "shots.json"), "utf8")).toBe("{}");
  });
  it("init puts film.py and sound.json in the AI's folder once, and never overwrites its own", async () => {
    act = (req) => { put(path.join(req.outDir, "film", "tools", "film.py"), "# template"); put(path.join(req.outDir, "film", "sound.json"), "{}"); };
    const { animi } = tools();
    await animi.run({ tool: "init", style: "clay", dur: 20, size: "landscape", name: "demo", lang: "en" });
    expect(readFileSync(path.join(work, "film", "tools", "film.py"), "utf8")).toBe("# template");
    put(path.join(work, "film", "tools", "film.py"), "# edited by the AI");
    act = (req) => put(path.join(req.outDir, "film", "tools", "film.py"), "# template again");
    await animi.run({ tool: "init", style: "clay", dur: 20, size: "landscape", name: "demo", lang: "en" });
    expect(readFileSync(path.join(work, "film", "tools", "film.py"), "utf8")).toBe("# edited by the AI");
  });
  it("brings a built prompt back to the AI's folder, but not its slot file", async () => {
    act = (req) => { put(path.join(req.outDir, "film", "prompts", "char_hero.txt"), "built"); put(path.join(req.outDir, "film", "prompts", "char_hero.slots.txt"), "slots"); };
    await tools().animi.run({ tool: "prompt", style: "clay", kind: "character", slots: "char_hero", size: "landscape" });
    expect(readFileSync(path.join(work, "film", "prompts", "char_hero.txt"), "utf8")).toBe("built");
    expect(existsSync(path.join(work, "film", "prompts", "char_hero.slots.txt"))).toBe(false);
  });
  it("a failed tool gives the AI the reasons it printed", async () => {
    result = { code: 1, tail: ["BAD shot 3 loops for 6.6 s", "lint: 1 failed"] };
    await expect(tools().animi.run({ tool: "lint" })).rejects.toThrow(/lint step failed.*BAD shot 3 loops/);
  });
  it("runs one tool at a time", async () => {
    let live = 0;
    let most = 0;
    act = () => undefined;
    const slow: ContainerRunner = { ...runner, async run(c, req) { live++; most = Math.max(most, live); await new Promise((r) => setTimeout(r, 15)); const out = await runner.run(c, req); live--; return out; } };
    const { animi } = tools({ runner: slow });
    await Promise.all([animi.run({ tool: "lint" }), animi.run({ tool: "board" }), animi.run({ tool: "styles" })]);
    expect(most).toBe(1);
  });
});

describe("look tool", () => {
  const first = async (p: Promise<unknown>) => (await p) as Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
  it("shows the AI's own picture and a sheet the tools made, as small JPEGs, and counts them", async () => {
    alphaPng(path.join(work, "film", "src", "hero.png"));
    mkdirSync(path.join(film, "work"), { recursive: true });
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=64x48", "-frames:v", "1", path.join(film, "work", "board_p1.jpg")]);
    const { look } = tools({ maxPictures: 2 });
    const a = await first(look.run({ file: "src/hero.png" }));
    expect(a[0]!.text).toContain("Pictures left in this run: 1");
    expect(a[1]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
    expect(Buffer.from(a[1]!.data!, "base64").subarray(0, 2).toString("hex")).toBe("ffd8");
    await first(look.run({ file: "work/board_p1.jpg" }));
    await expect(look.run({ file: "src/hero.png" })).rejects.toThrow(/no pictures left/);
  });
  it("refuses a path outside the list, a missing file and a link", async () => {
    const { look } = tools();
    for (const bad of ["../x.png", "/etc/hosts", "src/../x.png", "work/cells/a.png", "tools/film.py", "src/Hero.png", "work/board_p1.jpg.bak", 5, undefined]) await expect(look.run({ file: bad })).rejects.toBeInstanceOf(ToolMessage);
    await expect(look.run({ file: "src/none.png" })).rejects.toThrow(/no src\/none\.png/);
  });
});
