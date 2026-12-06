import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NotProcessedError } from "@/server/core/error-class";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { createPuppetImage, PUPPET_MODEL, PUPPET_STEP_BASE } from "@/server/animi/puppet-image";
import type { SafeFetch } from "@/server/providers/voice/eleven-types";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const PRICE = { unit: "per_image", microUsd: 250_000 } as const;
const KEY = "sk-test-SECRET-key-123";
let root: string;
let seen: Array<{ url: string; init: RequestInit }>;
let answer: () => Response;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "puppet-")));
  seen = [];
  answer = () => new Response(JSON.stringify({ data: [{ b64_json: PNG.toString("base64") }] }), { status: 200, headers: { "content-type": "application/json" } });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const fetchFake: SafeFetch = async (url, init) => { seen.push({ url, init }); return answer(); };
const ctx = (): StageContext => ({ paid: async (_s: unknown, call: (k: string, s: AbortSignal) => Promise<{ result: unknown }>) => (await call("run:0:0", new AbortController().signal)).result }) as unknown as StageContext;
const make = (over: Partial<Parameters<typeof createPuppetImage>[0]> = {}) => createPuppetImage({ fetch: fetchFake, getKey: async () => KEY, price: PRICE, root, readRef: async () => PNG, ...over });
const base = { prompt: "A clay fox at a kitchen table", aspect: "16:9" as const, transparent: true, budgetScopes: ["video:t"], callId: "hero|0|16:9|true|" };

describe("puppet picture", () => {
  it("asks for a transparent landscape picture with no references, and keeps the file", async () => {
    const art = await make().generate(ctx(), base);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe("https://api.openai.com/v1/images/generations");
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(seen[0]!.init.body as string)).toMatchObject({ model: PUPPET_MODEL, size: "1536x1024", quality: "high", output_format: "png", background: "transparent", n: 1 });
    expect(readFileSync(art.path).equals(PNG)).toBe(true);
    expect(art.provenance).toMatchObject({ provider: "openai_puppet", priceMicroUsd: 250_000, quoted: true });
    expect(art.path.startsWith(path.join(root, "generated-media"))).toBe(true);
  });
  it("asks for an opaque background for a set", async () => {
    await make().generate(ctx(), { ...base, transparent: false, aspect: "9:16" });
    expect(JSON.parse(seen[0]!.init.body as string)).toMatchObject({ background: "opaque", size: "1024x1536" });
  });
  it("sends references to the edit endpoint as a form, one part each", async () => {
    await make().generate(ctx(), { ...base, refs: ["a", "b"] });
    expect(seen[0]!.url).toBe("https://api.openai.com/v1/images/edits");
    const form = seen[0]!.init.body as FormData;
    expect(form.getAll("image[]")).toHaveLength(2);
    expect(form.get("background")).toBe("transparent");
    expect(form.get("model")).toBe(PUPPET_MODEL);
    expect((seen[0]!.init.headers as Record<string, string>)["content-type"]).toBeUndefined(); // the form sets its own, with the boundary
  });
  it("refuses before any request: no price, too many references, no budget, empty or huge prompt", async () => {
    await expect(make({ price: null }).generate(ctx(), base)).rejects.toBeInstanceOf(KnownFailure);
    await expect(make().generate(ctx(), { ...base, refs: ["a", "b", "c", "d", "e"] })).rejects.toBeInstanceOf(KnownFailure);
    await expect(make().generate(ctx(), { ...base, budgetScopes: [] })).rejects.toBeInstanceOf(KnownFailure);
    await expect(make().generate(ctx(), { ...base, prompt: "  " })).rejects.toBeInstanceOf(KnownFailure);
    await expect(make().generate(ctx(), { ...base, prompt: "x".repeat(8001) })).rejects.toBeInstanceOf(KnownFailure);
    expect(seen).toHaveLength(0);
  });
  it("refuses a reference that is too big before any request", async () => {
    await expect(make({ readRef: async () => Buffer.alloc(10 * 1024 * 1024 + 1) }).generate(ctx(), { ...base, refs: ["a"] })).rejects.toBeInstanceOf(KnownFailure);
    expect(seen).toHaveLength(0);
  });
  it("quotes the ceiling and refuses an unusable shape", () => {
    expect(make().quote({ aspect: "16:9", refs: 0 })).toBe(250_000);
    expect(make().quote({ aspect: "16:9", refs: 2 })).toBe(325_000); // each picture it reads adds 15%
    expect(() => make().quote({ aspect: "4:3" as never, refs: 0 })).toThrow(KnownFailure);
    expect(() => make({ price: null }).quote({ aspect: "16:9", refs: 0 })).toThrow(KnownFailure);
  });
  it("a refusal (4xx) was not charged; a server error or a bad answer is an unknown outcome", async () => {
    answer = () => new Response("{}", { status: 400 });
    await expect(make().generate(ctx(), base)).rejects.toBeInstanceOf(NotProcessedError);
    answer = () => new Response("{}", { status: 503 });
    const e = await make().generate(ctx(), base).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(NotProcessedError);
    expect(String((e as Error).message)).not.toContain(KEY);
    answer = () => new Response(JSON.stringify({ data: [{}] }), { status: 200 });
    await expect(make().generate(ctx(), base)).rejects.toThrow(/no picture/);
    answer = () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from("<html>").toString("base64") }] }), { status: 200 });
    await expect(make().generate(ctx(), base)).rejects.toThrow(/not a PNG/);
  });
  it("a missing key is refused before anything is sent", async () => {
    await expect(make({ getKey: async () => "" }).generate(ctx(), base)).rejects.toBeInstanceOf(NotProcessedError);
    expect(seen).toHaveLength(0);
    mkdirSync(path.join(root, "x"));
    writeFileSync(path.join(root, "x", "y"), "");
  });
});

describe("the ledger names of pictures", () => {
  const steps: Array<{ stepIndex?: number; toolCallIndex?: number }> = [];
  const spy = (): StageContext => ({ paid: async (st: { stepIndex?: number; toolCallIndex?: number }, call: (k: string, s: AbortSignal) => Promise<{ result: unknown }>) => (steps.push(st), (await call("k", new AbortController().signal)).result) }) as unknown as StageContext;
  it("are their own range, the same for the same call after a restart, and different for any other call", async () => {
    steps.length = 0;
    const m = make();
    await m.generate(spy(), base);
    await m.generate(spy(), base);
    await m.generate(spy(), { ...base, callId: "bg_kitchen|0|16:9|false|" });
    await m.generate(spy(), { ...base, prompt: "Another prompt" });
    await m.generate(spy(), { ...base, callId: "hero|1|16:9|true|" }); // a redo of the same picture is a new call
    for (const st of steps) expect(st.stepIndex).toBeGreaterThanOrEqual(PUPPET_STEP_BASE);
    expect(steps[0]).toEqual(steps[1]);
    const key = (i: number) => `${steps[i]!.stepIndex}:${steps[i]!.toolCallIndex}`;
    expect(new Set([0, 2, 3, 4].map(key)).size).toBe(4);
  });
});
