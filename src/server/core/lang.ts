// Doc 02 language rules, ported from the old lang.py. Pure: no IO. Speaking rates are planning estimates (words per
// second); Indic words are longer, so fewer fit in a second. The word range scales the English 60-150 (~100) short.

export const LANGS = ["en", "hi", "ta", "te", "ml", "kn"] as const;
export type Lang = (typeof LANGS)[number];

const INFO: Record<Lang, { name: string; script: string; wps: number }> = {
  en: { name: "English", script: "Latin", wps: 2.7 },
  hi: { name: "Hindi", script: "Devanagari", wps: 2.8 },
  ta: { name: "Tamil", script: "Tamil", wps: 2.0 },
  te: { name: "Telugu", script: "Telugu", wps: 2.1 },
  ml: { name: "Malayalam", script: "Malayalam", wps: 1.8 },
  kn: { name: "Kannada", script: "Kannada", wps: 2.1 },
};
const EN_WPS = INFO.en.wps;

export function isLang(x: unknown): x is Lang {
  return typeof x === "string" && (LANGS as readonly string[]).includes(x);
}

/** Spoken words: split on whitespace. A \w-style regex drops Indic combining vowel signs and would miscount. */
export function wordCount(text: string): number {
  return text.split(/\s+/u).filter(Boolean).length;
}

/** Spoken words per second at the language's normal pace. */
export const langName = (lang: Lang): string => INFO[lang].name;
/** Spoken words a Short aims for in English: about 45 s at the usual pace (the old 100 gave about 35 s on the local voice). */
export const SHORT_TARGET_WORDS = 120;
export const speakingRate = (lang: Lang): number => INFO[lang].wps;

export function wordRange(lang: Lang, speakingRate: number = INFO[lang].wps): { min: number; max: number } {
  if (!(speakingRate > 0) || !Number.isFinite(speakingRate)) throw new Error("speakingRate must be a positive number");
  const f = speakingRate / EN_WPS;
  return { min: Math.round(60 * f), max: Math.round(150 * f) };
}

/** Without this the AI writes formal book Tamil, which sounds stiff when a voice reads it. */
export const SPOKEN_TAMIL =
  "Write Tamil as people talk today at home (பேச்சுத் தமிழ்), never formal written Tamil (செந்தமிழ்). " +
  "Use spoken endings: இருந்துச்சு not இருந்தது, போயிட்டாரு not சென்றார், பாத்தான் not பார்த்தான், காலைல not காலையில், வீட்டுக்குள்ள not வீட்டிற்குள். " +
  "Use simple everyday Tamil words (உதவி, not ஹெல்ப்). Use an English word, in Tamil script, only where people really say it instead of the Tamil one (வெயிட், ஜாலி, ஆஃப் பண்ணு). " +
  "This applies to the narration, the captions and the moral.";

/** The same for English: without it the AI writes essay sentences, which sound read out rather than told. */
export const SPOKEN_ENGLISH =
  "Write English as a person tells it aloud to a friend, never as an essay. " +
  "Write American English, the way an American talks: American words and spelling (truck, faucet, color) and US units (feet, miles, pounds), converted correctly from the sourced figure. No heavy slang. " +
  "Use contractions (it's, don't, they'd) and short everyday words (so, not therefore; use, not utilize). " +
  "Write for anyone, including a child or a person who speaks English as a second language: plain words a 12-year-old knows, no jargon or textbook terms (if a real part name is needed, say it once with what it does, like \"a pump, it pushes the water up\"). " +
  "Keep sentences short and mix their lengths, with one idea in each. " +
  "Put a comma or a full stop where a speaker would breathe, and \"...\" only for a real pause before a turn. A \"?\" or \"!\" where the speaker would really ask or be surprised, so the voice does not read flat. " +
  "In a story, let the characters speak a short line or two in quotes. " +
  "Read every line aloud in your head: if nobody would say it, rewrite it.";

/** The spoken-style rule a film language is written under; the other languages have none. */
export function spokenRule(lang: Lang): string {
  return lang === "en" ? SPOKEN_ENGLISH : lang === "ta" ? SPOKEN_TAMIL : "";
}

export function draftInstruction(lang: Lang): string {
  if (lang === "en") return SPOKEN_ENGLISH;
  const { name, script } = INFO[lang];
  const { min, max } = wordRange(lang);
  const target = Math.round((SHORT_TARGET_WORDS * INFO[lang].wps) / EN_WPS);
  return (
    `LANGUAGE: write ALL viewer-facing text (narration, on-screen words, the title) in ${name} using the ${script} script. ` +
    `Keep beat ids and file names in English. Aim for about ${target} spoken words (${min}-${max}); ${name} words are longer than English ones. ` +
    "Do not transliterate into Latin letters. Evidence claim text may be written in English." +
    (spokenRule(lang) ? ` ${spokenRule(lang)}` : "")
  );
}
