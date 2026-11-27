// The Lemo tab (spec 2026-11-27): the choices of one film and the opening message of its Claude Code session. Pure: no IO.
import { z } from "zod";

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

export const lemoChoicesSchema = z.object({
  style: z.string().regex(/^[a-z0-9-]{1,60}$/),
  shape: z.enum(LEMO_SHAPES),
  language: z.enum(LEMO_LANGUAGES),
  voiceProvider: z.enum(LEMO_VOICE_PROVIDERS),
  voice: z.string().trim().min(1).max(100),
  music: z.enum(LEMO_MUSIC),
  model: z.enum(LEMO_MODELS),
  effort: z.enum(LEMO_EFFORTS),
});
export type LemoChoices = z.infer<typeof lemoChoicesSchema>;
export type LemoShape = LemoChoices["shape"];

export const LEMO_DEFAULTS = { shape: "tall", language: "en", voiceProvider: "voicestudio", music: "lemo", model: "claude-sonnet-5-5", effort: "medium" } as const satisfies Partial<LemoChoices>;

export const parseLemoChoices = (raw: unknown): LemoChoices | null => {
  const r = lemoChoicesSchema.safeParse(raw);
  return r.success ? r.data : null;
};

export interface LemoStyle {
  slug: string;
  name: string;
  category: string;
}

/** The library's styles/<slug>/style.json files as a list for the form, by category then name. */
export function parseLemoStyles(styleJsons: unknown[]): LemoStyle[] {
  const out: LemoStyle[] = [];
  for (const raw of styleJsons) {
    const s = (raw ?? {}) as { slug?: unknown; en?: unknown; category_en?: unknown };
    if (typeof s.slug !== "string" || typeof s.en !== "string" || LEMO_NO_IMAGE_STYLES.includes(s.slug) || !/^[a-z0-9-]{1,60}$/.test(s.slug)) continue;
    out.push({ slug: s.slug, name: s.en, category: typeof s.category_en === "string" ? s.category_en : "Other" });
  }
  return out.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
}

/** The first message of the session: as small as the owner's own chat brief. Add no rules here: that is what made earlier runs unlike chat. */
export function openingMessage(a: { topic: string; notes: string | null; styleName: string; choices: LemoChoices }): string {
  const c = a.choices;
  return [
    `/lemo-opuscar Make a film about: ${a.topic}`,
    ...(a.notes ? [`Notes: ${a.notes}`] : []),
    `Style: ${a.styleName} (${c.style}). Size: ${c.shape === "tall" ? "1080x1920" : "1920x1080"}. Language: ${c.language === "ta" ? "Tamil" : "English"}. At most 3 minutes.`,
    "For narration use ./lemo-voice instead of Kokoro: ./lemo-voice lines.json out_dir (same lines.json, same outputs as core/tts/tts.py).",
    ...(c.language === "ta" ? ["Tamil fonts are in ./fonts/ (Noto Sans Tamil). Check the voice with asr_check.py --lang ta."] : []),
    ...(c.music === "app" ? ["Make no music; the app adds music later."] : []),
    "Deliver the final film as out/final.mp4.",
  ].join("\n");
}
