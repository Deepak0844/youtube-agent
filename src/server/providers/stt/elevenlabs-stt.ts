import { FormData } from "undici"; // safeFetch sends with undici, which does not understand the global FormData
import { NotProcessedError } from "@/server/core/error-class";
import type { SafeFetch } from "../voice/eleven-types";
import { readCapped } from "../voice/elevenlabs";
import type { Transcriber } from "./voicestudio-stt";

// Speech-to-text through ElevenLabs (Scribe): one short wav in, its words with times out. Billed by ElevenLabs per second of audio.
export function createElevenLabsStt(cfg: { fetch: SafeFetch; getKey: () => Promise<string> }): Transcriber {
  return {
    async transcribe(wav, language, signal) {
      const form = new FormData();
      form.set("file", new Blob([Buffer.from(wav)], { type: "audio/wav" }), "chunk.wav");
      form.set("model_id", "scribe_v2");
      form.set("language_code", language);
      form.set("timestamps_granularity", "word");
      form.set("tag_audio_events", "false");
      const res = await cfg.fetch(
        "https://api.elevenlabs.io/v1/speech-to-text",
        { method: "POST", headers: { "xi-api-key": await cfg.getKey() }, body: form as unknown as BodyInit, signal },
        { timeoutMs: 120_000, maxRedirects: 0 },
      );
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        const hint = res.status === 401 ? " Check that the saved key is right and has the Speech to Text permission." : "";
        const message = `ElevenLabs speech-to-text answered ${res.status}.${hint}`; // the body is never shown
        // A 4xx (not 408) is refused before any work: not charged. Anything else stays unknown.
        if (res.status >= 400 && res.status <= 499 && res.status !== 408) throw new NotProcessedError(message, { status: res.status });
        throw new Error(message);
      }
      const body = JSON.parse((await readCapped(res)).toString("utf8")) as { words?: unknown } | null;
      if (!Array.isArray(body?.words)) throw new Error("ElevenLabs speech-to-text answer had no words.");
      return body.words.flatMap((w: { text?: unknown; type?: unknown; start?: unknown; end?: unknown }) =>
        w?.type === "word" && typeof w.text === "string" && typeof w.start === "number" && typeof w.end === "number" ? [{ word: w.text, startS: w.start, endS: w.end }] : [],
      );
    },
  };
}
