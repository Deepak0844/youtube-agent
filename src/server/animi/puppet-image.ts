import { createHash } from "node:crypto";
import { NotProcessedError } from "@/server/core/error-class";
import { quote as priceQuote, type PriceRule } from "@/server/core/media-catalog";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { BlockedAddressError } from "@/server/net/safe-fetch";
import type { MediaArtifact } from "@/server/providers/media-types";
import { checkImage, paidImage } from "@/server/providers/image";
import type { Aspect, ImageProvider } from "@/server/providers/media";
import { BEFORE_SEND, readCapped } from "@/server/providers/voice/elevenlabs";
import type { SafeFetch } from "@/server/providers/voice/eleven-types";

// The stop-motion styles draw every puppet and set as a picture: a transparent PNG per asset, steered by earlier pictures
// (a character sheet) so the look holds. One synchronous paid request, through the same gate as every other picture.

export interface PuppetImageDeps {
  fetch: SafeFetch;
  /** Decrypted per call; never cached or logged. */
  getKey: () => Promise<string>;
  /** The most one picture can cost (a ceiling, not a measured price): it is what is reserved and what is counted. Null = unpriced, refused. */
  price: PriceRule | null;
  /** Absolute storage root; pictures are kept under generated-media/. */
  root: string;
  /** The reference pictures' bytes, by the path the film gave. The caller has already checked the paths. */
  readRef: (ref: string) => Promise<Buffer>;
}

const HOST = "https://api.openai.com";
/** The model the stop-motion prompts are tried with. Swap here; the price ceiling must cover its most expensive picture. */
export const PUPPET_MODEL = "gpt-image-2.6-flare";
const QUALITY = "high";
const SIZE: Record<Aspect, string> = { "9:16": "1024x1536", "16:9": "1536x1024", "1:1": "1024x1024" };
export const MAX_REFS = 4;
const REF_SURCHARGE = 0.15;
/** The ledger's step numbers of these pictures: their own range, so they are told apart from voice and listening calls (and so a film's picture spend can be read back). */
export const PUPPET_STEP_BASE = 2_000_000;
const MAX_REF_BYTES = 10 * 1024 * 1024;
export const MAX_PUPPET_PROMPT = 8000;

export interface PuppetImageArgs {
  prompt: string;
  aspect: Aspect;
  /** Paths of earlier pictures the new one must match. */
  refs?: string[];
  /** A cut-out asset (character, prop, effect) needs a see-through background; a set does not. */
  transparent: boolean;
  budgetScopes: string[];
  /** What makes this call this call (the picture's name, which try it is, its shape and references). With the prompt it names the call in the ledger. */
  callId: string;
}

export interface PuppetImageProvider {
  capability: ImageProvider["capability"];
  /** Micro-USD one picture is reserved at; refuses when unpriced or the arguments are unusable. */
  quote(a: { aspect: Aspect; refs: number }): number;
  generate(ctx: StageContext, a: PuppetImageArgs): Promise<MediaArtifact>;
}

/** One POST (JSON or multipart) to the typed host. Same rules as the other pictures: a 4xx (not 408) was refused before any work; anything after the send is unknown. */
async function post(fetch: SafeFetch, url: string, key: string, body: string | FormData, signal: AbortSignal): Promise<Response> {
  const headers: Record<string, string> = { authorization: `Bearer ${key}` };
  if (typeof body === "string") headers["content-type"] = "application/json"; // a form sets its own, with the boundary
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers, body, signal }, { timeoutMs: 300_000, maxRedirects: 0 });
  } catch (err) {
    if (signal.aborted) throw signal.reason;
    if (err instanceof BlockedAddressError) throw new NotProcessedError("OpenAI address was blocked.");
    const code = (err as { cause?: { code?: unknown } })?.cause?.code;
    if (typeof code === "string" && BEFORE_SEND.has(code)) throw new NotProcessedError("OpenAI could not be reached.", { code });
    throw new Error("OpenAI request failed after it was sent.");
  }
  if (res.ok) return res;
  await res.body?.cancel().catch(() => undefined);
  if (res.status >= 400 && res.status <= 499 && res.status !== 408) throw new NotProcessedError(`OpenAI refused the request (${res.status}).`, { status: res.status });
  throw new Error(`OpenAI answered ${res.status}; the outcome is unknown.`);
}

export function createPuppetImage(deps: PuppetImageDeps): PuppetImageProvider {
  const capability: ImageProvider["capability"] = { id: "openai_puppet", refImages: true, seed: false, aspects: ["9:16", "16:9", "1:1"], maxRefs: MAX_REFS };
  const check = (a: { prompt?: string; aspect: string; refs?: string[] }) => {
    const prompt = checkImage(capability, deps.price, { prompt: "x", aspect: a.aspect, refs: a.refs });
    if (a.prompt !== undefined) {
      const t = a.prompt.replace(/\p{Cc}/gu, (c) => (c === "\n" || c === "\t" ? c : "")).trim();
      if (t === "" || Array.from(t).length > MAX_PUPPET_PROMPT) throw new KnownFailure(`A picture needs a description of 1 to ${MAX_PUPPET_PROMPT} characters.`);
      return t;
    }
    return prompt;
  };
  const quote: PuppetImageProvider["quote"] = (a) => {
    check({ aspect: a.aspect, refs: new Array<string>(a.refs).fill("") });
    // A picture made from others is billed for the pictures it reads too: each one adds 15% to the ceiling, so the ceiling holds.
    return Math.ceil(priceQuote(deps.price as PriceRule, 1) * (1 + REF_SURCHARGE * a.refs));
  };
  return {
    capability,
    quote,
    async generate(ctx, a) {
      const refs = a.refs ?? [];
      const prompt = check({ prompt: a.prompt, aspect: a.aspect, refs });
      const reserve = quote({ aspect: a.aspect, refs: refs.length });
      if (a.budgetScopes.length === 0) throw new KnownFailure("No budget is set for this picture, so it was not requested.");
      const bytes: Buffer[] = [];
      for (const r of refs) {
        const b = await deps.readRef(r);
        if (b.length > MAX_REF_BYTES) throw new KnownFailure("A reference picture is too big.");
        bytes.push(b);
      }
      const hash = createHash("sha256").update(`${a.callId}\0${prompt}`).digest("hex");
      const meta = { provider: "openai_puppet", model: PUPPET_MODEL, prompt, refs, aspect: a.aspect };
      return paidImage(ctx, { who: "OpenAI", root: deps.root, getKey: deps.getKey, budgetScopes: a.budgetScopes }, reserve, async (key, signal) => {
        const common = { model: PUPPET_MODEL, prompt, size: SIZE[a.aspect], quality: QUALITY, output_format: "png", background: a.transparent ? "transparent" : "opaque", n: 1 };
        let res: Response;
        if (bytes.length === 0) {
          res = await post(deps.fetch, `${HOST}/v1/images/generations`, key, JSON.stringify(common), signal);
        } else {
          const form = new FormData();
          for (const [k, v] of Object.entries(common)) form.append(k, String(v));
          bytes.forEach((b, i) => form.append("image[]", new Blob([new Uint8Array(b)], { type: "image/png" }), `ref${i}.png`));
          res = await post(deps.fetch, `${HOST}/v1/images/edits`, key, form, signal);
        }
        let b64: unknown;
        try {
          b64 = (JSON.parse((await readCapped(res, "OpenAI", 40 * 1024 * 1024)).toString("utf8")) as { data?: Array<{ b64_json?: unknown }> }).data?.[0]?.b64_json;
        } catch (err) {
          if (signal.aborted) throw signal.reason;
          throw new Error(err instanceof SyntaxError ? "OpenAI returned an unreadable answer." : "OpenAI's answer was cut off.");
        }
        if (typeof b64 !== "string" || b64 === "") throw new Error("OpenAI returned no picture.");
        return Buffer.from(b64, "base64");
      }, meta, { stepIndex: PUPPET_STEP_BASE + parseInt(hash.slice(0, 7), 16), toolCallIndex: parseInt(hash.slice(7, 14), 16) });
    },
  };
}
