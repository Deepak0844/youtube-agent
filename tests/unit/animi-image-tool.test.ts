import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { imageTools, type ImageToolDeps } from "@/server/animi/image-tool";
import type { PuppetImageProvider } from "@/server/animi/puppet-image";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { ToolMessage } from "@/server/engine/mcp/protocol";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const PRICE = 200_000;
let root: string;
let work: string;
let src: string;
let calls: Array<Record<string, unknown>>;
let asked: Array<{ spentMicroUsd: number; totalAfterMicroUsd: number }>;
let failNext: Error | undefined;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "ptool-")));
  work = path.join(root, "work");
  src = path.join(work, "film", "src");
  mkdirSync(src, { recursive: true });
  mkdirSync(path.join(root, "store"));
  calls = [];
  asked = [];
  failNext = undefined;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const maker: PuppetImageProvider = {
  capability: { id: "fake", refImages: true, seed: false, aspects: ["16:9", "9:16", "1:1"], maxRefs: 4 },
  quote: () => PRICE,
  async generate(_c, a) {
    calls.push(a as unknown as Record<string, unknown>);
    if (failNext) { const e = failNext; failNext = undefined; throw e; }
    const f = path.join(root, "store", `p${calls.length}.png`);
    writeFileSync(f, Buffer.concat([PNG, Buffer.from([calls.length])]));
    return { path: f, bytes: 1, sha256: "x", provenance: {} } as never;
  },
};
const tool = (over: Partial<ImageToolDeps> = {}, approve: ImageToolDeps["approve"] = async (n) => { asked.push(n); return n.totalAfterMicroUsd + 10 * PRICE; }) =>
  imageTools({ ctx: {} as StageContext, maker, workDir: work, budgetScopes: ["video:t"], maxImages: 5, capMicroUsd: 1_000_000, approve, ...over })[0]!;
const ok = { name: "hero_sheet8", prompt: "a clay fox", aspect: "landscape", transparent: true };
const text = async (p: Promise<{ type: string; text?: string }[]>) => (await p)[0]!.text!;

describe("make_picture", () => {
  it("saves the picture in film/src and says what is spent", async () => {
    const t = await text(tool().run(ok));
    expect(existsSync(path.join(src, "hero_sheet8.png"))).toBe(true);
    expect(t).toContain("film/src/hero_sheet8.png saved");
    expect(t).toContain("Pictures made: 1 of 5");
    expect(t).toContain("Spent $0.20 of the $1.00 cap");
    expect(calls[0]).toMatchObject({ aspect: "16:9", transparent: true, refs: [], budgetScopes: ["video:t"] });
  });
  it("reads a built prompt from film/prompts when given its name, and refuses both or a missing one", async () => {
    mkdirSync(path.join(work, "film", "prompts"), { recursive: true });
    writeFileSync(path.join(work, "film", "prompts", "char_hero.txt"), "a built clay fox prompt");
    const t = tool();
    const rest: Record<string, unknown> = { ...ok };
    delete rest.prompt;
    await t.run({ ...rest, promptFile: "char_hero" });
    expect(calls[0]).toMatchObject({ prompt: "a built clay fox prompt" });
    await expect(t.run({ ...ok, promptFile: "char_hero", name: "b" })).rejects.toThrow(/not both/);
    await expect(t.run({ ...rest, promptFile: "nope", name: "c" })).rejects.toThrow(/build it first/);
    await expect(t.run({ ...rest, promptFile: "../x", name: "d" })).rejects.toBeInstanceOf(ToolMessage);
    expect(calls).toHaveLength(1);
  });
  it("refuses a bad name, prompt, aspect or missing transparent flag, and spends nothing", async () => {
    const t = tool();
    for (const bad of [{ name: "../x" }, { name: "A b" }, { prompt: "" }, { aspect: "wide" }, { aspect: "constructor" }, { transparent: "yes" }, { refs: ["a/b"] }, { refs: ["a", "b", "c", "d", "e"] }]) {
      await expect(t.run({ ...ok, ...bad })).rejects.toBeInstanceOf(ToolMessage);
    }
    expect(calls).toHaveLength(0);
    expect(asked).toHaveLength(0);
  });
  it("matches earlier pictures by name, and refuses one that is not there", async () => {
    const t = tool();
    await expect(t.run({ ...ok, refs: ["hero_sheet8"] })).rejects.toThrow(/no film\/src\/hero_sheet8\.png/);
    await t.run(ok);
    await t.run({ ...ok, name: "hero_act", refs: ["hero_sheet8"] });
    expect(calls[1]).toMatchObject({ refs: ["hero_sheet8"] });
  });
  it("never overwrites: a second try needs redo, keeps the old one, and stops after three redos", async () => {
    const t = tool({ maxImages: 10 });
    await t.run(ok);
    await expect(t.run(ok)).rejects.toThrow(/redo true/);
    await expect(t.run({ ...ok, name: "other", redo: true })).rejects.toThrow(/nothing to redo/);
    const first = readFileSync(path.join(src, "hero_sheet8.png"));
    await t.run({ ...ok, redo: true });
    expect(readFileSync(path.join(src, "hero_sheet8_bad1.png")).equals(first)).toBe(true);
    await t.run({ ...ok, redo: true });
    await t.run({ ...ok, redo: true });
    expect(existsSync(path.join(src, "hero_sheet8_bad3.png"))).toBe(true);
    await expect(t.run({ ...ok, redo: true })).rejects.toThrow(/made 4 times/);
  });
  it("asks the owner before the first picture, and again only when the approved total would be passed", async () => {
    const t = tool({}, async (n) => { asked.push(n); return n.totalAfterMicroUsd + PRICE; }); // approves this one and one more
    await t.run(ok);
    await t.run({ ...ok, name: "b" });
    expect(asked).toHaveLength(1);
    await t.run({ ...ok, name: "c" });
    expect(asked).toHaveLength(2);
    expect(asked[1]).toMatchObject({ spentMicroUsd: 2 * PRICE, totalAfterMicroUsd: 3 * PRICE });
  });
  it("makes nothing when the owner says no", async () => {
    await expect(tool({}, async () => 0).run(ok)).rejects.toThrow(/not approved/);
    await expect(tool({}, async (n) => n.totalAfterMicroUsd - 1).run(ok)).rejects.toThrow(/not approved/);
    expect(calls).toHaveLength(0);
  });
  it("never passes the hard cap or the picture limit, whatever the owner approves", async () => {
    const t = tool({ capMicroUsd: 2 * PRICE + 1, maxImages: 10 }, async () => 99 * PRICE);
    await t.run(ok);
    await t.run({ ...ok, name: "b" });
    await expect(t.run({ ...ok, name: "c" })).rejects.toThrow(/cap for this run/);
    const u = tool({ maxImages: 1 });
    await u.run({ ...ok, name: "d" });
    await expect(u.run({ ...ok, name: "e" })).rejects.toThrow(/may make 1 pictures/);
  });
  it("gives the money back when the maker refused before sending, and keeps it counted when the outcome is unknown", async () => {
    const t = tool({ capMicroUsd: 2 * PRICE, maxImages: 10 });
    failNext = new KnownFailure("this image shape is not supported");
    await expect(t.run(ok)).rejects.toThrow(/not supported/);
    await t.run(ok);
    await t.run({ ...ok, name: "b" }); // two pictures fit: the refused one was not counted
    const u = tool({ capMicroUsd: 2 * PRICE, maxImages: 10 });
    failNext = new Error("answered 503; the outcome is unknown");
    await expect(u.run({ ...ok, name: "z" })).rejects.toThrow(/unknown/);
    await u.run({ ...ok, name: "y" });
    await expect(u.run({ ...ok, name: "x" })).rejects.toThrow(/cap for this run/); // the unknown one was counted
  });
  it("refuses a link inside the work folder", async () => {
    const outside = path.join(root, "outside");
    mkdirSync(outside);
    rmSync(src, { recursive: true });
    symlinkSync(outside, src);
    await expect(tool().run(ok)).rejects.toThrow(/Links are not allowed/);
    expect(calls).toHaveLength(0);
  });
  it("makes one picture at a time", async () => {
    const t = tool({}, async (n) => n.totalAfterMicroUsd + 10 * PRICE);
    const results = await Promise.all([t.run({ ...ok, name: "a" }), t.run({ ...ok, name: "b" }), t.run({ ...ok, name: "c" })]);
    expect(results).toHaveLength(3);
    expect(calls.map((c) => c.refs)).toEqual([[], [], []]);
  });
});
