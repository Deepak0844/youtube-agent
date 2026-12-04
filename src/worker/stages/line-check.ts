import { readFile } from "node:fs/promises";
import path from "node:path";
import { BudgetRefusedError, CancelRequestedError, KnownFailure, LeaseLostError, NeedsDecisionError } from "@/server/core/paid-call";
import { StageAbort, type StageContext } from "@/server/core/stage-handler";
import { loudnessProblem, wordProblem } from "@/server/core/voice-check";
import type { VideoLanguage } from "@/server/db/videos";
import type { Transcriber } from "@/server/providers/stt/voicestudio-stt";
import type { MixDeps } from "@/server/render/mix";
import { loudnessDb, trimmedWav } from "./voice-audio";

/**
 * One take of a film line, judged on the very file the film would get (levelled and trimmed): its loudness, and what speech-to-text hears.
 * Tamil speech-to-text is not proven yet, so Tamil word differences only warn. A speech-to-text failure throws: nothing passes unchecked.
 */
export async function checkLine(a: { mix: MixDeps; ctx: StageContext; file: string; expected: string[]; lang: VideoLanguage; transcriber: Transcriber }): Promise<{ problem: string | null; warning: string | null }> {
  const out = path.join(a.ctx.attemptDir, "check.wav");
  const seconds = await trimmedWav(a.mix, a.ctx, a.file, out);
  const loud = loudnessProblem(await loudnessDb(a.mix, a.ctx, out, seconds));
  if (loud) return { problem: loud, warning: null };
  const heard = await a.transcriber.transcribe(await readFile(out), a.lang, a.ctx.signal).catch((e: unknown) => {
    if ([StageAbort, BudgetRefusedError, CancelRequestedError, LeaseLostError, NeedsDecisionError].some((stop) => e instanceof stop)) throw e;
    throw new KnownFailure(`The voice could not be checked: ${e instanceof Error ? e.message : "speech-to-text failed."}`);
  });
  const words = wordProblem(a.expected, heard.map((w) => w.word.trim()).join(" "));
  return a.lang === "ta" ? { problem: null, warning: words } : { problem: words, warning: null };
}
