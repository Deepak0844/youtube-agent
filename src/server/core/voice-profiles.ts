// VoiceStudio's voice profiles, for the New video screen's voice choice. Pure: no IO. The list comes from another program on this
// computer, so every field is checked and cut.

export const VOICE_NAME_MAX = 60;
export const VOICE_PROFILES_MAX = 50;

export interface VoiceProfile { name: string; language: string }

/** The profiles in VoiceStudio's `GET /profiles` reply (an array of objects with a name and a language). Anything else is dropped; demo profiles are not offered. */
export function parseVoiceProfiles(body: unknown): VoiceProfile[] {
  if (!Array.isArray(body)) return [];
  const seen = new Set<string>();
  const out: VoiceProfile[] = [];
  for (const p of body) {
    const o = (p ?? {}) as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name.replace(/[\u0000-\u001f<>]/g, "").trim() : "";
    if (!name || [...name].length > VOICE_NAME_MAX || o.is_demo === 1 || o.is_demo === true || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, language: typeof o.language === "string" && o.language.trim() ? o.language.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 30) : "Auto" });
    if (out.length === VOICE_PROFILES_MAX) break;
  }
  return out;
}

/** Can a profile read this narration language? "Auto" reads any; otherwise its language must be the narration's. */
export function voiceFits(profileLanguage: string, narration: "en" | "ta"): boolean {
  const l = profileLanguage.trim().toLowerCase();
  if (l === "" || l === "auto") return true;
  return narration === "en" ? l === "english" || l === "en" : l === "tamil" || l === "ta";
}

/** The profile to preselect for a narration language: "" (the default voice) when that fits it or nothing else does. */
export function autoVoice(choices: { defaultName: string | null; profiles: readonly VoiceProfile[] }, narration: "en" | "ta"): string {
  const fallback = choices.profiles.find((p) => p.name === choices.defaultName);
  if (!fallback || voiceFits(fallback.language, narration)) return "";
  return choices.profiles.find((p) => voiceFits(p.language, narration))?.name ?? "";
}
