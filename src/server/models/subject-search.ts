import { cleanText, fetchPreview } from "@/server/box/model-tools";
import { modelCache } from "./cache";
import { searchModels, type ModelCandidate, type SourceDeps } from "./sources";

// The subject picker's search: run by the app (never the browser), so previews come back as data URLs and an id the owner
// clicks is checked against the app's own fresh results.

const MAX_PREVIEW_BYTES = 200 * 1024; // eight of them go to the page in one answer
const LEADING = new Set(["why", "how", "what", "does", "do", "is", "are", "a", "an", "the"]);

/** The picker's first search words, from the film's topic. The owner can change them. */
export function subjectWords(topic: string): string {
  const words = topic.toLowerCase().replace(/[^\p{L}\p{N}\s-]+/gu, " ").split(/\s+/).filter(Boolean);
  while (words.length && LEADING.has(words[0]!)) words.shift();
  return words.slice(0, 6).join(" ").slice(0, 60).trim();
}

export type SubjectCandidate = ModelCandidate & { previewUrl: string | null };
interface SearchDeps { sources: SourceDeps; root: string }

async function search(words: string, d: SearchDeps): Promise<{ found: ModelCandidate[]; notes: string[] }> {
  const kept = await modelCache(d.root).search(words).catch(() => [] as ModelCandidate[]);
  const { found, notes } = await searchModels(words, d.sources).catch(() => ({ found: [] as ModelCandidate[], notes: ["The search failed. Try again."] }));
  const all = [...kept, ...found.filter((f) => !kept.some((k) => k.id === `kept:${f.id}`))].slice(0, 8);
  return { found: all.map((c) => ({ ...c, name: cleanText(c.name, 100), author: cleanText(c.author, 80) })), notes };
}

export async function findSubjects(words: string, d: SearchDeps): Promise<{ found: SubjectCandidate[]; notes: string[] }> {
  const { found, notes } = await search(words.trim().slice(0, 120), d);
  const withPreviews = await Promise.all(found.map(async (c) => {
    const p = await fetchPreview(c.preview, d.sources);
    return { ...c, previewUrl: p && p.data.length <= MAX_PREVIEW_BYTES ? `data:${p.type};base64,${p.data.toString("base64")}` : null };
  }));
  return { found: withPreviews, notes };
}

/** The candidate with this id in a fresh search for these words, or null: what the browser sends is never trusted. */
export async function pickOffered(words: string, id: string, d: SearchDeps): Promise<ModelCandidate | null> {
  const { found } = await search(words.trim().slice(0, 120), d);
  return found.find((c) => c.id === id) ?? null;
}
