import { describe, expect, it } from "vitest";
import { NotProcessedError } from "@/server/core/error-class";
import { KnownFailure } from "@/server/core/paid-call";
import { createElevenLabsStt } from "@/server/providers/stt/elevenlabs-stt";

const stt = (res: Response, seen: { url?: string; init?: RequestInit } = {}) =>
  createElevenLabsStt({
    getKey: async () => "sk_test",
    fetch: async (url, init) => {
      Object.assign(seen, { url, init });
      return res;
    },
  });
const run = (s: ReturnType<typeof stt>) => s.transcribe(new Uint8Array([1, 2]), "ta", new AbortController().signal);

describe("ElevenLabs speech-to-text", () => {
  it("sends the wav with the key and language, and keeps only the words", async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const words = [{ text: "one", type: "word", start: 0, end: 0.4 }, { text: " ", type: "spacing", start: 0.4, end: 0.5 }, { text: "two", type: "word", start: 0.5, end: 1 }];
    expect(await run(stt(Response.json({ words }), seen))).toEqual([{ word: "one", startS: 0, endS: 0.4 }, { word: "two", startS: 0.5, endS: 1 }]);
    expect(seen.url).toBe("https://api.elevenlabs.io/v1/speech-to-text");
    expect(new Headers(seen.init!.headers).get("xi-api-key")).toBe("sk_test");
    const form = seen.init!.body as unknown as { get(k: string): unknown };
    expect([form.get("model_id"), form.get("language_code")]).toEqual(["scribe_v2", "ta"]);
  });
  it("marks a refusal as not charged, and leaves anything else unknown", async () => {
    await expect(run(stt(new Response("", { status: 429 })))).rejects.toBeInstanceOf(NotProcessedError);
    await expect(run(stt(new Response("", { status: 500 })))).rejects.not.toBeInstanceOf(KnownFailure);
  });
  it("says what to check when the key is refused, and fails on an answer with no words", async () => {
    await expect(run(stt(new Response("secret body", { status: 401 })))).rejects.toThrow("ElevenLabs speech-to-text answered 401. Check that the saved key is right and has the Speech to Text permission.");
    await expect(run(stt(Response.json({})))).rejects.toThrow("had no words");
  });
});

describe("ElevenLabs speech-to-text, before anything is sent", () => {
  const signal = new AbortController().signal;
  it("a network that never reached ElevenLabs, or an unreadable key, is not charged", async () => {
    const down = createElevenLabsStt({ getKey: async () => "k", fetch: async () => { throw Object.assign(new Error("x"), { cause: { code: "ENOTFOUND" } }); } });
    await expect(down.transcribe(new Uint8Array([1]), "en", signal)).rejects.toBeInstanceOf(NotProcessedError);
    const noKey = createElevenLabsStt({ getKey: async () => { throw new Error("vault"); }, fetch: async () => new Response("{}") });
    await expect(noKey.transcribe(new Uint8Array([1]), "en", signal)).rejects.toBeInstanceOf(NotProcessedError);
  });
  it("a failure after sending stays unknown", async () => {
    const reset = createElevenLabsStt({ getKey: async () => "k", fetch: async () => { throw Object.assign(new Error("x"), { cause: { code: "ECONNRESET" } }); } });
    const e = await reset.transcribe(new Uint8Array([1]), "en", signal).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(NotProcessedError);
  });
});
