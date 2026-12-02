import { autocompleteUrl, candidateKeywords, parseAutocomplete, seedQueries } from "@/server/core/keywords";
import type { Lang } from "@/server/core/lang";
import { safeFetch } from "@/server/net/safe-fetch";

export type KeywordFetcher = (url: string) => Promise<string>;

const TIMEOUT_MS = 8_000;
const MAX_BYTES = 64 * 1024;
const defaultFetcher: KeywordFetcher = async (url) => {
  const res = await safeFetch(url, { redirect: "manual" }, { mode: "indirect", maxRedirects: 0, timeoutMs: TIMEOUT_MS });
  if (!res.ok) { void res.body?.cancel(); throw new Error(`suggest ${res.status}`); }
  // Read at most MAX_BYTES: a reply that is longer is cut and cancelled, never read whole.
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    if (size > MAX_BYTES) { void reader.cancel(); break; }
  }
  return Buffer.concat(chunks).subarray(0, MAX_BYTES).toString("utf8");
};

/**
 * What people type for this topic, from YouTube's suggest box, through the app's safe fetcher. Only the topic's own words are
 * sent. Never throws: a down, limited or changed endpoint gives [] and the caller marks the keyword "no data".
 */
export async function fetchKeywords(topic: string, lang: Lang, fetcher: KeywordFetcher = defaultFetcher): Promise<string[]> {
  const got = await Promise.allSettled(seedQueries(topic).map(async (q) => parseAutocomplete(await fetcher(autocompleteUrl(q, lang)))));
  return candidateKeywords(got.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])));
}
