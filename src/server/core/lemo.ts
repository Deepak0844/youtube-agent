// The Lemo tab (spec 2026-11-27): the choices of one film and the opening message of its Claude Code session. Pure: no IO.
import { z } from "zod";
import { youBuildBrief } from "./you-build";

export const NO_HELPER = "The Mac helper is not running. Run helper/mac/setup.sh.";
export const LEMO_CAP_INR = 300;
export const LEMO_MIN_S = 5;
export const LEMO_MAX_S = 180;
/** Styles that need an image generator (owner: no paid images). */
export const LEMO_NO_IMAGE_STYLES: readonly string[] = ["comic-history", "manga-panels", "text-flash-cuts"];
export const LEMO_MODELS = ["claude-sonnet-5-5", "claude-opus-5-5"] as const;
export const LEMO_EFFORTS = ["medium", "high"] as const;
export const LEMO_SHAPES = ["tall", "wide"] as const;
export const LEMO_LANGUAGES = ["en", "ta"] as const;
export const LEMO_VOICE_PROVIDERS = ["voicestudio", "elevenlabs"] as const;
export const LEMO_MUSIC = ["lemo", "app"] as const;
/** The longest a film may be, in seconds, and how the session is told. A longer film costs more. */
/** "70" is the fixed length of a You build film; a normal film picks one of the others. */
export const LEMO_LENGTHS = ["60", "70", "90", "180"] as const;
const LENGTH_WORDS = { "60": "60 seconds", "70": "70 seconds", "90": "90 seconds", "180": "3 minutes" } as const;
export const LEMO_VIDEO_TYPES = ["normal", "you_build"] as const;
/** What a You build film always is, whatever the form sent. */
const YOU_BUILD_FIXED = { shape: "tall", length: "70", music: "lemo" } as const;

export const lemoChoicesSchema = z.object({
  style: z.string().regex(/^[a-z0-9-]{1,60}$/),
  shape: z.enum(LEMO_SHAPES),
  language: z.enum(LEMO_LANGUAGES),
  voiceProvider: z.enum(LEMO_VOICE_PROVIDERS),
  voice: z.string().trim().min(1).max(100),
  music: z.enum(LEMO_MUSIC),
  model: z.enum(LEMO_MODELS),
  effort: z.enum(LEMO_EFFORTS),
  length: z.enum(LEMO_LENGTHS),
  videoType: z.enum(LEMO_VIDEO_TYPES),
}).refine((c) => (c.videoType === "you_build" ? c.shape === YOU_BUILD_FIXED.shape && c.length === YOU_BUILD_FIXED.length && c.music === YOU_BUILD_FIXED.music : c.length !== YOU_BUILD_FIXED.length));
export type LemoChoices = z.infer<typeof lemoChoicesSchema>;
export type LemoShape = LemoChoices["shape"];

export const LEMO_DEFAULTS = { shape: "tall", language: "en", voiceProvider: "voicestudio", music: "lemo", model: "claude-sonnet-5-5", effort: "medium", length: "90", videoType: "normal" } as const satisfies Partial<LemoChoices>;

export const parseLemoChoices = (raw: unknown): LemoChoices | null => {
  const r = lemoChoicesSchema.safeParse(raw);
  return r.success ? r.data : null;
};

export interface LemoStyle {
  slug: string;
  name: string;
  category: string;
  /** what the library says the style is good for */
  uses?: string[];
}

/** The library's styles/<slug>/style.json files as a list for the form, by category then name. */
export function parseLemoStyles(styleJsons: unknown[]): LemoStyle[] {
  const out: LemoStyle[] = [];
  for (const raw of styleJsons) {
    const s = (raw ?? {}) as { slug?: unknown; en?: unknown; category_en?: unknown; uses?: unknown };
    if (typeof s.slug !== "string" || typeof s.en !== "string" || LEMO_NO_IMAGE_STYLES.includes(s.slug) || !/^[a-z0-9-]{1,60}$/.test(s.slug)) continue;
    const uses = Array.isArray(s.uses) ? s.uses.filter((u): u is string => typeof u === "string") : [];
    out.push({ slug: s.slug, name: s.en, category: typeof s.category_en === "string" ? s.category_en : "Other", ...(uses.length ? { uses } : {}) });
  }
  return out.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
}

/** The first message of the session: as small as the owner's own chat brief. Add no rules here: that is what made earlier runs unlike chat. */
export function openingMessage(a: { topic: string; notes: string | null; styleName: string; choices: LemoChoices }): string {
  const c = a.choices;
  const language = c.language === "ta" ? "Tamil" : "English";
  const narration = "For narration use ./lemo-voice instead of Kokoro: ./lemo-voice lines.json out_dir (same lines.json, same outputs as core/tts/tts.py).";
  const tamil = c.language === "ta" ? ["Tamil fonts are in ./fonts/ (Noto Sans Tamil). Check the voice with asr_check.py --lang ta."] : [];
  const deliver = [
    "Deliver the final film as out/final.mp4.",
    'Also write out/evidence.json for the facts the film states: {"claims":[{"text":"...","kind":"sourced","source_url":"https://...","quote":"..."},{"text":"...","kind":"computed","method":"..."}]}. A quote is copied word for word from a page you opened; if you have none, leave it "". Never make one up.',
  ];
  if (c.videoType === "you_build") {
    const topic = /^you build\b/i.test(a.topic) ? a.topic : `You build ${a.topic}`;
    return [`/lemo-opuscar Make a film about: ${topic}`, ...(a.notes ? [`Notes: ${a.notes}`] : []), `Size: 1080x1920. Language: ${language}. About ${LENGTH_WORDS[c.length]}.`, ...youBuildBrief(c.language), narration, ...tamil, ...deliver].join("\n");
  }
  return [
    `/lemo-opuscar Make a film about: ${a.topic}`,
    ...(a.notes ? [`Notes: ${a.notes}`] : []),
    `Style: ${a.styleName} (${c.style}). Size: ${c.shape === "tall" ? "1080x1920" : "1920x1080"}. Language: ${language}. At most ${LENGTH_WORDS[c.length]}.`,
    narration,
    ...tamil,
    ...(c.music === "app" ? ["Make no music; the app adds music later."] : []),
    ...deliver,
  ].join("\n");
}

/** The Lemo tab's form. Failures are fixed sentences: nothing typed is echoed back. */
export function parseNewLemoForm(form: { get(name: string): unknown }): { ok: true; value: { topic: string; notes: string | null; channelId: string | null; choices: LemoChoices } } | { ok: false; message: string } {
  const text = (name: string): string => {
    const v = form.get(name);
    return typeof v === "string" ? v.trim() : "";
  };
  const topic = text("topic").replace(/\s+/g, " ");
  if (topic.length < 1 || topic.length > 200) return { ok: false, message: "Write a topic of 1 to 200 characters." };
  const notes = text("notes");
  if (notes.length > 2000) return { ok: false, message: "Keep the notes under 2000 characters." };
  if (!text("voice")) return { ok: false, message: "Write the voice's name." };
  const videoType = text("videoType") || "normal";
  const sent = Object.fromEntries(["style", "shape", "language", "voiceProvider", "voice", "music", "model", "effort", "length"].map((k) => [k, text(k)]));
  const choices = parseLemoChoices({ ...sent, ...(videoType === "you_build" ? YOU_BUILD_FIXED : {}), videoType });
  if (!choices) return { ok: false, message: "Pick every option from its list." };
  return { ok: true, value: { topic, notes: notes || null, channelId: text("channel") || null, choices } };
}
