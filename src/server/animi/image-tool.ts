import { copyFile, mkdir, readFile, rename, stat } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { ToolMessage, type McpContent, type McpTool } from "@/server/engine/mcp/protocol";
import { noLinks } from "@/server/engine/mcp/work-paths";
import type { Aspect } from "@/server/providers/media";
import { createTurns, type Turns } from "./queue";
import { MAX_PUPPET_PROMPT, MAX_REFS, type PuppetImageProvider } from "./puppet-image";

// The one paid hand of a stop-motion film: draw one picture. The AI cannot spend more than the owner approved, and never
// more than the hard cap, whatever it asks. Pictures are kept: a picture that did not work is renamed, never deleted.

export interface ImageToolDeps {
  ctx: StageContext;
  maker: PuppetImageProvider;
  /** The film's work folder; pictures go to film/src/<name>.png inside it. */
  workDir: string;
  budgetScopes: string[];
  /** The most pictures one run may make. */
  maxImages: number;
  /** The most one run may spend, in micro-USD, whatever the owner approves. */
  capMicroUsd: number;
  /** What earlier runs of this film already made and (at most) spent, so the limits hold for the whole film. */
  before?: { made: number; spentMicroUsd: number };
  /** Shared with the toolkit tools. */
  turns?: Turns;
  /**
   * Asks the owner before money is spent. Called when this picture would take the total past what is approved so far; given
   * the total it needs. Answers the new approved total (at least what was asked) or 0 for no.
   */
  approve(need: { spentMicroUsd: number; thisMicroUsd: number; totalAfterMicroUsd: number; images: number }): Promise<number>;
}

const NAME = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const ASPECTS: Record<string, Aspect> = { landscape: "16:9", portrait: "9:16", square: "1:1" };
const MAX_REDOS = 3;
const say = (text: string): McpContent[] => [{ type: "text", text }];
const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(2)}`;
const exists = (f: string) => stat(f).then(() => true, () => false);

export function imageTools(d: ImageToolDeps): McpTool[] {
  let made = d.before?.made ?? 0;
  let spent = d.before?.spentMicroUsd ?? 0;
  let approved = 0;
  const turns = d.turns ?? createTurns(); // one picture at a time, and not while a toolkit tool runs: money is counted in order

  const run = async (a: Record<string, unknown>): Promise<McpContent[]> => {
    const { name, promptFile, aspect, transparent, refs, redo } = a;
    let { prompt } = a;
    if (typeof name !== "string" || !NAME.test(name)) throw new ToolMessage("name is small letters, numbers, hyphens and underscores, such as hero_sheet8.");
    if (promptFile !== undefined) {
      if (prompt !== undefined) throw new ToolMessage("Give prompt or promptFile, not both.");
      if (typeof promptFile !== "string" || !NAME.test(promptFile)) throw new ToolMessage("promptFile is the name of a built prompt in film/prompts, such as char_hero.");
      const file = path.join(d.workDir, "film", "prompts", `${promptFile}.txt`);
      await noLinks(d.workDir, file);
      prompt = await readFile(file, "utf8").catch(() => {
        throw new ToolMessage(`There is no film/prompts/${promptFile}.txt: build it first with the animi tool (prompt).`);
      });
    }
    if (typeof prompt !== "string" || prompt.trim() === "" || Array.from(prompt).length > MAX_PUPPET_PROMPT) throw new ToolMessage(`prompt (or promptFile) is the full built prompt text, 1 to ${MAX_PUPPET_PROMPT} characters.`);
    const shape = typeof aspect === "string" && Object.hasOwn(ASPECTS, aspect) ? ASPECTS[aspect] : undefined;
    if (!shape) throw new ToolMessage("aspect is landscape, portrait or square.");
    if (typeof transparent !== "boolean") throw new ToolMessage("transparent is true for a character, prop or effect and false for a set.");
    const want = refs === undefined ? [] : refs;
    if (!Array.isArray(want) || want.length > MAX_REFS || want.some((r) => typeof r !== "string" || !NAME.test(r))) throw new ToolMessage(`refs is at most ${MAX_REFS} names of pictures already in film/src.`);
    const src = path.join(d.workDir, "film", "src");
    const refFiles = (want as string[]).map((r) => path.join(src, `${r}.png`));
    for (const f of refFiles) {
      await noLinks(d.workDir, f);
      if (!(await exists(f))) throw new ToolMessage(`There is no film/src/${path.basename(f)} to match yet.`);
    }
    const file = path.join(src, `${name}.png`);
    await noLinks(d.workDir, file);
    const had = await exists(file);
    if (had && redo !== true) throw new ToolMessage(`film/src/${name}.png already exists. To make it again on purpose, pass redo true: the old one is kept as ${name}_bad1.png.`);
    if (!had && redo === true) throw new ToolMessage(`film/src/${name}.png does not exist, so there is nothing to redo.`);
    let bad = 0;
    while (await exists(path.join(src, `${name}_bad${bad + 1}.png`))) bad++;
    if (had && bad >= MAX_REDOS) throw new ToolMessage(`${name} has been made ${MAX_REDOS + 1} times. Use it as it is, or change the plan (split the sheet, recompose).`);

    if (made >= d.maxImages) throw new ToolMessage(`This run may make ${d.maxImages} pictures and has made ${made}. Finish with what you have.`);
    const price = d.maker.quote({ aspect: shape, refs: want.length });
    if (spent + price > d.capMicroUsd) throw new ToolMessage(`The cap for this run is ${usd(d.capMicroUsd)} and ${usd(spent)} is spent: another picture (${usd(price)}) would pass it. Finish with what you have.`);
    if (spent + price > approved) {
      const limit = await d.approve({ spentMicroUsd: spent, thisMicroUsd: price, totalAfterMicroUsd: spent + price, images: made });
      if (!(limit >= spent + price)) throw new ToolMessage("The owner has not approved more spending for this film. Finish with what you have.");
      approved = Math.min(limit, d.capMicroUsd);
    }
    // Counted before the call: a picture that fails after being sent may still have been charged. Only a refusal
    // before any money moved (a KnownFailure) gives it back.
    spent += price;
    made += 1;
    const art = await d.maker.generate(d.ctx, { prompt, aspect: shape, refs: want as string[], transparent, budgetScopes: d.budgetScopes, callId: `${name}|${had ? bad + 1 : 0}|${shape}|${transparent}|${want.join(",")}` }).catch((e: unknown) => {
      if (e instanceof KnownFailure) {
        spent -= price;
        made -= 1;
      }
      throw e;
    });
    await mkdir(src, { recursive: true });
    if (had) await rename(file, path.join(src, `${name}_bad${bad + 1}.png`));
    await copyFile(art.path, file);
    return say(`film/src/${name}.png saved (${shape}, ${transparent ? "transparent" : "opaque"}). Pictures made: ${made} of ${d.maxImages}. Spent ${usd(spent)} of the ${usd(d.capMicroUsd)} cap.`);
  };

  return [{
    name: "make_picture",
    description: `Make ONE picture with the image model, from a finished prompt: pass promptFile, the name of a prompt built with the animi tool (prompt) in film/prompts, or the text itself as prompt. Saved as film/src/<name>.png. It costs money: the owner approves the total, and there is a hard cap and a picture limit. refs lists up to ${MAX_REFS} pictures already in film/src that the new one must match (a character sheet for an action sheet, the main set for another set). A picture that is wrong is made again with redo true, at most ${MAX_REDOS} times; the old one is kept as <name>_bad1.png.`,
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        prompt: { type: "string" },
        promptFile: { type: "string" },
        aspect: { type: "string", enum: Object.keys(ASPECTS) },
        transparent: { type: "boolean" },
        refs: { type: "array", items: { type: "string" }, maxItems: MAX_REFS },
        redo: { type: "boolean" },
      },
      required: ["name", "aspect", "transparent"],
      additionalProperties: false,
    },
    run: (args) =>
      turns.next(() => run(typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {})).catch((e: unknown) => {
        if (e instanceof ToolMessage) throw e;
        if (e instanceof KnownFailure) throw new ToolMessage(e.message);
        throw e;
      }),
  }];
}
