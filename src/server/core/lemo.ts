// The Lemo tab (spec 2026-11-27): the choices of one film and the opening message of its Claude Code session. Pure: no IO.
import { z } from "zod";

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
export const LEMO_LENGTHS = ["60", "90", "180"] as const;
const LENGTH_WORDS = { "60": "60 seconds", "90": "90 seconds", "180": "3 minutes" } as const;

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
});
export type LemoChoices = z.infer<typeof lemoChoicesSchema>;
export type LemoShape = LemoChoices["shape"];

export const LEMO_DEFAULTS = { shape: "tall", language: "en", voiceProvider: "voicestudio", music: "lemo", model: "claude-sonnet-5-5", effort: "medium", length: "90" } as const satisfies Partial<LemoChoices>;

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
  return [
    `/lemo-opuscar Make a film about: ${a.topic}`,
    ...(a.notes ? [`Notes: ${a.notes}`] : []),
    `Style: ${a.styleName} (${c.style}). Size: ${c.shape === "tall" ? "1080x1920" : "1920x1080"}. Language: ${c.language === "ta" ? "Tamil" : "English"}. At most ${LENGTH_WORDS[c.length]}.`,
    "For narration use ./lemo-voice instead of Kokoro: ./lemo-voice lines.json out_dir (same lines.json, same outputs as core/tts/tts.py).",
    ...(c.language === "ta" ? ["Tamil fonts are in ./fonts/ (Noto Sans Tamil). Check the voice with asr_check.py --lang ta."] : []),
    ...(c.music === "app" ? ["Make no music; the app adds music later."] : []),
    "Deliver the final film as out/final.mp4.",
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
  const choices = parseLemoChoices(Object.fromEntries(["style", "shape", "language", "voiceProvider", "voice", "music", "model", "effort", "length"].map((k) => [k, text(k)])));
  if (!choices) return { ok: false, message: "Pick every option from its list." };
  return { ok: true, value: { topic, notes: notes || null, channelId: text("channel") || null, choices } };
}
