import { readFile } from "node:fs/promises";
import path from "node:path";
import type pg from "pg";
import { KnownFailure } from "@/server/core/paid-call";
import { secretName } from "@/server/core/provider-keys";
import type { Keyring } from "@/server/core/vault-crypto";
import { getPriceRule } from "@/server/db/media-registry";
import { getSecret, hasSecret } from "@/server/db/vault";
import { noLinks } from "@/server/engine/mcp/work-paths";
import { hostedFetch } from "@/worker/stages/voice-for";
import { createPuppetImage, type PuppetImageProvider } from "./puppet-image";

/** The registry row that holds the price ceiling of one stop-motion picture. */
export const PUPPET_PROVIDER = "openai_puppet";
/** The stop-motion pictures use the owner's saved OpenAI key. */
const KEY = "openai";

/**
 * The picture maker of a stop-motion film. Refused before any money is spent when the provider is off, unpriced or has no key.
 * A picture to match is named by its short name and read from film/src in the AI's work folder.
 */
/** Why stop-motion pictures cannot be made now, or null. Asked before a film starts, so nothing is spent on a film that cannot finish. */
export async function puppetProblem(db: pg.Pool): Promise<string | null> {
  if (!(await getPriceRule(db, PUPPET_PROVIDER))) return "Stop-motion pictures are off or have no price (Settings → Providers: switch on the stop-motion picture maker).";
  if (!(await hasSecret(db, secretName(KEY)))) return "Stop-motion pictures need your OpenAI key saved first (Settings → Keys).";
  return null;
}

export async function puppetFor(db: pg.Pool, loader: () => Keyring, a: { root: string; workDir: string }): Promise<PuppetImageProvider> {
  const why = await puppetProblem(db);
  if (why) throw new KnownFailure(why);
  const price = (await getPriceRule(db, PUPPET_PROVIDER))!;
  return createPuppetImage({
    fetch: hostedFetch,
    getKey: () => getSecret(db, loader(), secretName(KEY)),
    price,
    root: a.root,
    readRef: async (name) => {
      const file = path.join(a.workDir, "film", "src", `${name}.png`);
      await noLinks(a.workDir, file);
      return readFile(file);
    },
  });
}
