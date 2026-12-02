import type pg from "pg";
import { parseVoiceProfiles, type VoiceProfile } from "@/server/core/voice-profiles";
import { resolveRoute } from "@/server/db/media-registry";
import { loadLocalServices, loadVoiceServers } from "@/server/db/system-settings";
import { safeFetch } from "@/server/net/safe-fetch";

export interface VoiceChoices {
  /** The profile the default voice route uses, or null when narration does not come from VoiceStudio. */
  defaultName: string | null;
  profiles: VoiceProfile[];
  /** Why no profile list is shown, or null. */
  note: string | null;
}

const TIMEOUT_MS = 5_000;

/** The profiles the owner can pick for one film. Never throws: a missing route, another voice provider or a VoiceStudio that does not answer gives no list and a plain note. */
export async function loadVoiceChoices(db: pg.Pool): Promise<VoiceChoices> {
  const route = await resolveRoute(db, "voice", { format: "short", videoKind: "mango" }).catch(() => null);
  if (!route || route.provider !== "voicestudio") return { defaultName: null, profiles: [], note: null };
  const base = (await loadVoiceServers(db).then((v) => v.voicestudio_url).catch(() => "")).replace(/\/+$/, "");
  if (!base) return { defaultName: route.voice ?? null, profiles: [], note: "The VoiceStudio address is not set, so the voice list is not available. The default voice will be used." };
  try {
    const res = await safeFetch(`${base}/profiles`, { headers: { accept: "application/json" } }, { mode: "typed", localServices: await loadLocalServices(db), maxRedirects: 0, timeoutMs: TIMEOUT_MS });
    if (!res.ok) throw new Error(String(res.status));
    const profiles = parseVoiceProfiles(JSON.parse((await res.text()).slice(0, 256 * 1024)));
    return { defaultName: route.voice ?? null, profiles, note: profiles.length ? null : "VoiceStudio has no voice profiles. The default voice will be used." };
  } catch {
    return { defaultName: route.voice ?? null, profiles: [], note: "VoiceStudio did not answer, so the voice list is not available. The default voice will be used." };
  }
}
