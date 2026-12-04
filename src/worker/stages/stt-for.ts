import type pg from "pg";
import { KnownFailure } from "@/server/core/paid-call";
import { secretName, type ProviderId } from "@/server/core/provider-keys";
import type { Keyring } from "@/server/core/vault-crypto";
import { getSetting } from "@/server/db/settings";
import { loadLocalServices } from "@/server/db/system-settings";
import { getSecret, hasSecret } from "@/server/db/vault";
import { createElevenLabsStt } from "@/server/providers/stt/elevenlabs-stt";
import { createVoiceStudioStt, type Transcriber } from "@/server/providers/stt/voicestudio-stt";
import { assertVoiceStudioUrl } from "@/server/providers/voice/voicestudio";
import { hostedFetch } from "./voice-for";

/**
 * The speech-to-text for film lines and uploaded clip sources. The owner's VoiceStudio when its address is saved in Settings (on this computer
 * unless a key is saved and the address is https; same address rules as narration), otherwise ElevenLabs with the saved ElevenLabs key.
 * Refuses in plain words BEFORE any audio is sent when neither is set up or the address is unsafe.
 */
export function createTranscriberFor(db: pg.Pool, loader: () => Keyring): () => Promise<Transcriber> {
  return async () => {
    const baseUrl = String(await getSetting(db, "voice.voicestudio_url"));
    if (!baseUrl) {
      const name = secretName("elevenlabs" as ProviderId);
      if (!(await hasSecret(db, name))) throw new KnownFailure("Speech-to-text is needed to check the audio: save an ElevenLabs key, or set the VoiceStudio address, in Settings → Providers.");
      return createElevenLabsStt({ fetch: hostedFetch, getKey: () => getSecret(db, loader(), name) });
    }
    const keySaved = await hasSecret(db, secretName("voicestudio" as ProviderId));
    assertVoiceStudioUrl(baseUrl, keySaved);
    const localServices = await loadLocalServices(db);
    return createVoiceStudioStt({ baseUrl, localServices, getKey: async () => (keySaved ? getSecret(db, loader(), secretName("voicestudio" as ProviderId)) : null) });
  };
}
