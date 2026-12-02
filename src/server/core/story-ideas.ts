import { STORY_THEMES, type StoryTheme } from "./film-form";
import { langName, type Lang } from "./lang";

// The New video form's story step: the model offers a few story ideas for the chosen theme, and the owner picks one. The only
// inputs are the theme (a fixed list) and the language, so no free text reaches the prompt. The reply is untrusted data. Pure: no IO.

export const STORY_IDEAS_SYSTEM = "You suggest ideas for short children's stories. You have no tools. Reply with ONLY the JSON asked for.";
export const STORY_IDEAS_WANTED = 4;
/** Fewer usable ideas than this and the form says so and offers "suggest again". */
export const STORY_IDEAS_MIN_USABLE = 2;

export interface StoryIdea { title: string; line: string; source: "fable" | "original" }

export function storyIdeasPrompt(i: { theme: StoryTheme; lang: Lang }): { system: string; user: string } {
  const moral = STORY_THEMES.find((t) => t.id === i.theme)!.moral;
  const user = [
    `Suggest ${STORY_IDEAS_WANTED} ideas for a 15 to 30 second children's story whose moral is about ${moral}.`,
    "Mix public-domain fables (Aesop and the like, to be retold in our own words) with original ideas: at least one of each. Each has ONE main character, an animal or a child, that is easy to draw, and a problem that can be seen at once.",
    `Write the ideas in ${langName(i.lang)}. Each idea: "title" (at most 60 characters), "line" (one sentence, at most 120 characters, saying what happens), "source" ("fable" or "original").`,
    'Reply with ONLY JSON: {"ideas":[{"title":"...","line":"...","source":"fable"}]}',
  ].join("\n\n");
  return { system: STORY_IDEAS_SYSTEM, user };
}

/** Fenced or bare JSON, up to STORY_IDEAS_WANTED usable ideas. Anything else is dropped. */
export function parseStoryIdeas(raw: string): StoryIdea[] {
  const span = (open: string, close: string): string => { const i = raw.indexOf(open), j = raw.lastIndexOf(close); return i >= 0 && j > i ? raw.slice(i, j + 1) : ""; };
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)?.[1] ?? "";
  let list: unknown;
  for (const body of [fenced, span("{", "}"), span("[", "]")]) {
    let json: unknown;
    try { json = JSON.parse(body); } catch { continue; }
    list = Array.isArray(json) ? json : (json as { ideas?: unknown } | null)?.ideas;
    if (Array.isArray(list)) break;
  }
  if (!Array.isArray(list)) return [];
  const out: StoryIdea[] = [];
  for (const x of list) {
    const { title, line, source } = (x ?? {}) as Record<string, unknown>;
    if (typeof title !== "string" || typeof line !== "string") continue;
    const t = title.trim().replace(/[<>]/g, ""), l = line.trim().replace(/[<>]/g, "");
    if (!t || !l || [...t].length > 60 || [...l].length > 120 || out.some((o) => o.title.toLowerCase() === t.toLowerCase())) continue;
    out.push({ title: t, line: l, source: source === "fable" ? "fable" : "original" });
    if (out.length === STORY_IDEAS_WANTED) break;
  }
  return out;
}
