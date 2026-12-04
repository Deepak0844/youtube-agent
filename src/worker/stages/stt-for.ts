import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type pg from "pg";
import { KnownFailure } from "@/server/core/paid-call";
import type { SttWord } from "@/server/core/source-ingest";
import type { StageContext } from "@/server/core/stage-handler";
import { secretName, type ProviderId } from "@/server/core/provider-keys";
import type { Keyring } from "@/server/core/vault-crypto";
import { getPriceRule } from "@/server/db/media-registry";
import { getSetting } from "@/server/db/settings";
import { loadLocalServices } from "@/server/db/system-settings";
import { getSecret, hasSecret } from "@/server/db/vault";
import { createElevenLabsStt } from "@/server/providers/stt/elevenlabs-stt";
import { createVoiceStudioStt, type Transcriber } from "@/server/providers/stt/voicestudio-stt";
import { assertVoiceStudioUrl } from "@/server/providers/voice/voicestudio";
import { parseWav, wavSeconds } from "@/server/providers/voice/wav";
import { hostedFetch } from "./voice-for";

// ElevenLabs Scribe batch price in micro-USD per audio hour. Published at $0.20 to $0.22; the higher one, so a cap is never undercounted.
const SCRIBE_MICRO_USD_PER_HOUR = 220_000;

export interface SttUse {
  ctx: StageContext;
  /** Storage root: heard words are kept in <root>/stt-cache. */
  root: string;
  budgetScopes: () => Promise<string[]>;
}

/** Every call is reserved and recorded against the budgets, and the same audio is never paid for twice. */
function metered(inner: Transcriber, use: SttUse): Transcriber {
  return {
    async transcribe(wav, language, signal) {
      const hash = createHash("sha256").update(`scribe_v2\0${language}\0`).update(wav).digest("hex");
      const file = path.join(use.root, "stt-cache", `${hash}.json`);
      const saved = await readFile(file, "utf8").then((t) => JSON.parse(t) as SttWord[], () => null);
      if (saved) return saved;
      const reserve = Math.ceil((wavSeconds(parseWav(Buffer.from(wav))) * SCRIBE_MICRO_USD_PER_HOUR) / 3600);
      const words = await use.ctx.paid(
        // The call key comes from the audio, so a restarted run gets the stored answer instead of paying again.
        { reserveMicroUsd: reserve, budgetScopes: await use.budgetScopes(), kind: "paid", stepIndex: 1_000_000 + parseInt(hash.slice(0, 7), 16), toolCallIndex: parseInt(hash.slice(7, 14), 16) },
        async (_key, callSignal) => ({ result: await inner.transcribe(wav, language, AbortSignal.any([signal, callSignal])), actualMicroUsd: reserve }),
      );
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify(words));
      return words;
    },
  };
}

/**
 * The speech-to-text for film lines and the finished film. The owner's VoiceStudio when its address is saved in Settings (on this computer
 * unless a key is saved and the address is https; same address rules as narration), otherwise ElevenLabs, which is paid: only with the
 * ElevenLabs voice switched on and priced and its key saved. Refuses in plain words BEFORE any audio is sent.
 */
export function createTranscriberFor(db: pg.Pool, loader: () => Keyring, fetchFn: typeof hostedFetch = hostedFetch): (use: SttUse) => Promise<Transcriber> {
  return async (use) => {
    const baseUrl = String(await getSetting(db, "voice.voicestudio_url"));
    if (!baseUrl) {
      const name = secretName("elevenlabs" as ProviderId);
      if (!(await getPriceRule(db, "elevenlabs")) || !(await hasSecret(db, name))) {
        throw new KnownFailure("Speech-to-text is needed to check the audio: set the VoiceStudio address, or save an ElevenLabs key and switch ElevenLabs voice on, in Settings → Providers.");
      }
      return metered(createElevenLabsStt({ fetch: fetchFn, getKey: () => getSecret(db, loader(), name) }), use);
    }
    const keySaved = await hasSecret(db, secretName("voicestudio" as ProviderId));
    assertVoiceStudioUrl(baseUrl, keySaved);
    const localServices = await loadLocalServices(db);
    return createVoiceStudioStt({ baseUrl, localServices, getKey: async () => (keySaved ? getSecret(db, loader(), secretName("voicestudio" as ProviderId)) : null) });
  };
}
