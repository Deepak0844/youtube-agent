import { mkdirSync, mkdtempSync, readFileSync, existsSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runAnimi } from "@/server/animi/runner";
import type { AnimiJob } from "@/server/animi/jobs";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import type { ContainerRunner } from "@/server/providers/renderer/container-runner";
import type { RenderRequest } from "@/server/render/render-job";

// The stop-motion tool runs on a staged copy, in the container; only plain files go in and come back. The runner here is a fake that
// plays the container: it reads /in and writes /out/film like animi.sh does.
let root: string;
let film: string;
let seen: RenderRequest[];
let inSeen: string[];

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "animi-run-")));
  film = path.join(root, "film");
  mkdirSync(path.join(film, "src"), { recursive: true });
  mkdirSync(path.join(root, "attempt"));
  writeFileSync(path.join(film, "sound.json"), "{}");
  writeFileSync(path.join(film, "src", "hero.png"), "png");
  seen = [];
  inSeen = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ctx = { attemptDir: "", signal: new AbortController().signal, claim: { stageRunId: "run-1" }, config: { render: { timeoutS: 600, cpus: 2, memoryMb: 3000, pids: 512 } } } as unknown as StageContext;
const ctxNow = (): StageContext => ({ ...ctx, attemptDir: path.join(root, "attempt") }) as StageContext;
const fake = (act: (req: RenderRequest) => void, r: Partial<{ code: number | null; timedOut: boolean; truncated: boolean; aborted: boolean }> = {}, tail: string[] = []): ContainerRunner => ({
  async run(_c, req) {
    seen.push(req);
    act(req);
    return { r: { code: 0, signal: null, timedOut: false, truncated: false, aborted: false, ...r }, tail } as never;
  },
  info: async () => ({}) as never, list: async () => [], remove: async () => undefined,
});
const writes = (req: RenderRequest) => {
  inSeen = ["sound.json", "src/hero.png"].filter((f) => existsSync(path.join(req.inDir, f)));
  mkdirSync(path.join(req.outDir, "film", "work"), { recursive: true });
  writeFileSync(path.join(req.outDir, "film", "work", "board.jpg"), "jpg");
  writeFileSync(path.join(req.outDir, "film", "sound.json"), '{"name":"x"}');
  mkdirSync(path.join(req.outDir, "film", "frames"), { recursive: true });
  writeFileSync(path.join(req.outDir, "film", "frames", "0001.png"), "big");
};
const job: AnimiJob = { tool: "board" };

describe("runAnimi", () => {
  it("stages the film, runs the fixed tool, and copies back what it made, never the frames", async () => {
    const r = await runAnimi(ctxNow(), { runner: fake(writes), filmDir: film, job });
    expect(seen[0]).toMatchObject({ kind: "mango-animi", animi: job });
    expect(seen[0]!.config).toEqual({ timeoutS: 600, cpus: 2, memoryMb: 3000, pids: 512 });
    expect(inSeen).toEqual(["sound.json", "src/hero.png"]);
    expect(readFileSync(path.join(film, "work", "board.jpg"), "utf8")).toBe("jpg");
    expect(readFileSync(path.join(film, "sound.json"), "utf8")).toBe('{"name":"x"}');
    expect(existsSync(path.join(film, "frames"))).toBe(false);
    expect(r.changed.sort()).toEqual(["sound.json", "work/board.jpg"]);
  });
  it("leaves no staging folder behind", async () => {
    await runAnimi(ctxNow(), { runner: fake(writes), filmDir: film, job });
    expect(existsSync(path.join(root, "attempt", seen[0]!.inDir.split("/").pop()!))).toBe(false);
    expect(existsSync(seen[0]!.outDir)).toBe(false);
  });
  it("a failing, slow or noisy tool changes nothing and says why", async () => {
    await expect(runAnimi(ctxNow(), { runner: fake(writes, { code: 1 }, ["BAD shot 3"]), filmDir: film, job })).rejects.toThrow(/board step failed.*BAD shot 3/);
    await expect(runAnimi(ctxNow(), { runner: fake(writes, { timedOut: true }), filmDir: film, job })).rejects.toThrow(/took too long/);
    await expect(runAnimi(ctxNow(), { runner: fake(writes, { truncated: true }), filmDir: film, job })).rejects.toThrow(/too much output/);
    expect(existsSync(path.join(film, "work"))).toBe(false);
    expect(readFileSync(path.join(film, "sound.json"), "utf8")).toBe("{}");
  });
  it("refuses a link in the film folder before anything runs", async () => {
    symlinkSync("/etc/hosts", path.join(film, "src", "link.png"));
    await expect(runAnimi(ctxNow(), { runner: fake(writes), filmDir: film, job })).rejects.toBeInstanceOf(KnownFailure);
    expect(seen).toHaveLength(0);
  });
  it("refuses a link the container leaves behind", async () => {
    const evil = fake((req) => {
      mkdirSync(path.join(req.outDir, "film"), { recursive: true });
      symlinkSync("/etc/hosts", path.join(req.outDir, "film", "x.png"));
    });
    await expect(runAnimi(ctxNow(), { runner: evil, filmDir: film, job })).rejects.toThrow(/link/);
  });
  it("leaves out files of a kind the tools never make, going in and coming back", async () => {
    writeFileSync(path.join(film, "run.sh"), "echo");
    writeFileSync(path.join(film, "a.exe"), "x");
    const sneaky = fake((req) => {
      inSeen = ["run.sh", "a.exe"].filter((f) => existsSync(path.join(req.inDir, f)));
      mkdirSync(path.join(req.outDir, "film"), { recursive: true });
      writeFileSync(path.join(req.outDir, "film", "evil.sh"), "x");
    });
    await runAnimi(ctxNow(), { runner: sneaky, filmDir: film, job });
    expect(inSeen).toEqual([]);
    expect(existsSync(path.join(film, "evil.sh"))).toBe(false);
  });
  it("needs the container to leave its film folder", async () => {
    await expect(runAnimi(ctxNow(), { runner: fake(() => undefined), filmDir: film, job })).rejects.toThrow(/left no film folder/);
  });
  it("copies back only what the tools make, never the app's voice takes, credits or sync list", async () => {
    mkdirSync(path.join(film, "voice"));
    writeFileSync(path.join(film, "voice", "n01.wav"), "real take");
    writeFileSync(path.join(film, ".synced.json"), '["real"]');
    writeFileSync(path.join(film, "CREDITS"), "real credits");
    const swap = fake((req) => {
      mkdirSync(path.join(req.outDir, "film", "voice"), { recursive: true });
      writeFileSync(path.join(req.outDir, "film", "voice", "n01.wav"), "swapped");
      writeFileSync(path.join(req.outDir, "film", ".synced.json"), "[]");
      writeFileSync(path.join(req.outDir, "film", "CREDITS"), "swapped");
      writeFileSync(path.join(req.outDir, "film", "src.png"), "x");
      mkdirSync(path.join(req.outDir, "film", "audio"), { recursive: true });
      writeFileSync(path.join(req.outDir, "film", "audio", "lines.json"), "{}");
    });
    const r = await runAnimi(ctxNow(), { runner: swap, filmDir: film, job });
    expect(readFileSync(path.join(film, "voice", "n01.wav"), "utf8")).toBe("real take");
    expect(readFileSync(path.join(film, ".synced.json"), "utf8")).toBe('["real"]');
    expect(readFileSync(path.join(film, "CREDITS"), "utf8")).toBe("real credits");
    expect(r.changed).toEqual(["audio/lines.json"]);
  });
});
