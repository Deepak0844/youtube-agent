import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { lineCacheKey } from "@/server/core/voice-lines";
import { dropLine, lookupLine, placeLineFile, storeLine, touchLine, type VoiceLineRow } from "@/server/db/voice-lines";
import type { VideoLanguage } from "@/server/db/videos";
import { hashStoredFile } from "@/server/storage/hash-file";
import { safeJoin } from "@/server/storage/paths";
import type { StageDeps, VoiceChoice } from "./deps";
import { audioSeconds } from "./voice-audio";

// Voicing a list of lines through the routed provider, shared by the narration step and a film's lines.

/** The cached row for this line, or null. A row whose file is missing or changed is dropped and counts as a miss. */
async function cachedLine(deps: StageDeps, key: string): Promise<VoiceLineRow | null> {
  const row = await lookupLine(deps.db, key);
  if (!row) return null;
  const ok = await hashStoredFile(deps.root, row.filePath).then((d) => d.sha256 === row.sha256 && d.bytes === row.bytes, () => false);
  if (ok) return row;
  await dropLine(deps.db, key);
  return null;
}

const keyOf = (choice: VoiceChoice, lang: VideoLanguage, text: string): string =>
  // The provider is part of the key, so a different provider (or a fake) can never be served this provider's line.
  // voice and provider:model are part of the key, so a changed voice can never reuse the old voice's saved audio
  lineCacheKey({ text, voice: choice.voice, model: `${choice.providerId}:${choice.model ?? ""}`, lang, settings: choice.provider.cacheSettings?.({ model: choice.model }) ?? {} });

/** The lines with no saved audio: the only ones that could cost money now. */
export async function unsavedLines(deps: StageDeps, lang: VideoLanguage, choice: VoiceChoice, texts: string[]): Promise<string[]> {
  const found = await Promise.all(texts.map((text) => cachedLine(deps, keyOf(choice, lang, text))));
  return texts.filter((_text, i) => !found[i]);
}

/**
 * A paid call replays by (stage run, step) only. The mark records which voice route paid for this line; a retry under a different
 * route would store the old voice's audio under the new voice's cache key, so it refuses instead (the old audio stays put, never re-paid).
 */
export async function guardPaidLineVoice(pendingDir: string, lineIndex: number, key: string): Promise<void> {
  const mark = path.join(pendingDir, `line-${lineIndex}.key`);
  const prior = await readFile(mark, "utf8").catch(() => null);
  if (prior === null) return writeFile(mark, key, { mode: 0o600 });
  if (prior !== key) throw new KnownFailure("The voice changed after this line was paid for, so its saved audio belongs to the old voice. Switch the voice back, or check the provider's billing page before paying again.");
}

/** Judges every take before a film may use it. A rejected free take is never saved; a paid one is saved but not used while it fails. */
export interface LineCheck {
  /** Null = good. Gets the audio file of a saved line or of a new take. A throw stops the step: it does not use up a take. */
  reject(file: string, lineIndex: number): Promise<string | null>;
  /** True for a rejection that is only a doubt about the words (speech-to-text can mishear). A line whose takes all fail that way is kept
   * (the last take) and listed in `soft` so the caller can warn, instead of stopping the whole film. Other rejections stay hard. */
  soft?(reason: string): boolean;
  /** Takes allowed per line. Only free voices may have more than 1. */
  maxTakes: number;
  /** Called as soon as a take has cost money, before it is judged, so a later failure cannot lose the spend. */
  paid?(microUsd: number): Promise<void>;
}

/** A retake needs its own seed: a saved voice profile otherwise repeats its own. New for each run, the same on a restart. */
const retakeSeed = (stageRunId: string, lineIndex: number, take: number): number =>
  parseInt(createHash("sha256").update(`retake\0${stageRunId}\0${lineIndex}\0${take}`).digest("hex").slice(0, 8), 16) % 2_147_483_647;

/**
 * One cached line at a time. A line already in the cache is never paid for again; each MISSING line is made by the adapter, which reserves and
 * pays inside its own ctx.paid, in order. A line's row is stored as soon as its audio is on disk, so a crash after line N resumes without
 * repaying lines 1..N. `madeMicroUsd` is what this call newly spent. With a `check`, a line that never passes is listed in `bad` and left out
 * of `rows`, so `rows` lines up with `texts` only when `bad` is empty.
 */
export async function speakLines(deps: StageDeps, ctx: StageContext, lang: VideoLanguage, choice: VoiceChoice, texts: string[], check?: LineCheck): Promise<{ rows: VoiceLineRow[]; made: number; madeMicroUsd: number; bad: Array<{ index: number; reason: string }>; soft: Array<{ index: number; reason: string }> }> {
  const { provider, providerId, voice, model } = choice;
  const rows: VoiceLineRow[] = [];
  const bad: Array<{ index: number; reason: string }> = [];
  const soft: Array<{ index: number; reason: string }> = [];
  const takes = check?.maxTakes ?? 1;
  let made = 0;
  let madeMicroUsd = 0;
  for (const [lineIndex, text] of texts.entries()) {
    // Every line uses exactly `takes` step numbers, used or not: a restarted run then replays the right call for each line and take.
    let steps = 0;
    const fillSteps = () => { for (; steps < takes; steps++) ctx.nextStep(); };
    const key = keyOf(choice, lang, text);
    const hit = await cachedLine(deps, key);
    if (hit) {
      const rejectedHit = check ? await check.reject(await safeJoin(deps.root, ...hit.filePath.split("/")), lineIndex) : null;
      if (rejectedHit === null) {
        fillSteps();
        await touchLine(deps.db, key);
        rows.push(hit);
        continue;
      }
      // A saved PAID line is never bought again by itself (speech-to-text can mishear): it is kept and reported, and the session
      // decides whether to send other words.
      if (provider.quote({ text, lang, voice, ...(model && { model }) }) > 0) {
        fillSteps();
        if (check?.soft?.(rejectedHit)) { rows.push(hit); soft.push({ index: lineIndex, reason: rejectedHit }); } else bad.push({ index: lineIndex, reason: rejectedHit });
        continue;
      }
      await dropLine(deps.db, key);
    }
    // The paid audio is written to a folder that does NOT depend on the attempt's fence, so a resumed attempt (higher fence, old
    // attempt folder swept) replaying this paid step still finds the file. It is deleted only after the line's row is stored.
    const pendingDir = await safeJoin(deps.root, "voice-pending", ctx.claim.stageRunId);
    await mkdir(pendingDir, { recursive: true, mode: 0o700 });
    let kept: VoiceLineRow | null = null;
    let reason = "";
    let fallback: { file: string; r: Awaited<ReturnType<typeof provider.synthesise>> } | null = null; // the last free take that only failed on its words
    // Into the content-addressed cache first, then measured: a measuring failure after paying leaves the audio findable on replay.
    const store = async (audioPath: string, r: { priceMicroUsd: number; wordTimings: Awaited<ReturnType<typeof provider.synthesise>>["wordTimings"]; timingsKind: Awaited<ReturnType<typeof provider.synthesise>>["timingsKind"] }): Promise<VoiceLineRow> => {
      const rel = await placeLineFile(deps.root, key, path.extname(audioPath).slice(1).toLowerCase(), audioPath);
      const durationS = await audioSeconds(deps.mix, ctx, await safeJoin(deps.root, ...rel.split("/")));
      const d = await hashStoredFile(deps.root, rel);
      const { row } = await storeLine(deps.db, deps.root, { cacheKey: key, provider: providerId, bytes: d.bytes, sha256: d.sha256, durationS, wordTimings: r.wordTimings, timingsKind: r.timingsKind, filePath: rel, priceMicroUsd: r.priceMicroUsd });
      await rm(audioPath, { force: true }); // the cache holds the copy and the row exists: a replay no longer needs the pending file
      return row;
    };
    for (let take = 0; take < takes && !kept; take++) {
      ctx.signal.throwIfAborted();
      await guardPaidLineVoice(pendingDir, lineIndex, key);
      steps++;
      const r = await provider.synthesise({ ...ctx, attemptDir: pendingDir } as StageContext, { text, lang, voice, ...(model && { model }), ...(take > 0 && { seed: retakeSeed(ctx.claim.stageRunId, lineIndex, take) }) });
      if (!(await stat(r.audioPath).then((f) => f.isFile(), () => false))) {
        // A restart replays an earlier take whose audio was thrown away after it failed the check. Only a free voice has retakes.
        if (check && provider.quote({ text, lang, voice, ...(model && { model }) }) === 0) { reason ||= "an earlier take was thrown away"; continue; }
        throw new KnownFailure("The audio for a paid line is missing from disk. Check the provider's billing page before running this step again.");
      }
      made++;
      madeMicroUsd += r.priceMicroUsd;
      if (r.priceMicroUsd > 0) await check?.paid?.(r.priceMicroUsd);
      // A free take is judged before it is kept. A paid one is saved first, so it can never be bought twice: not after a failed check,
      // and not when the check itself fails. A saved line is judged again each time it is asked for.
      const paidVoice = provider.quote({ text, lang, voice, ...(model && { model }) }) > 0;
      if (check && !paidVoice) {
        const rejected = await check.reject(r.audioPath, lineIndex);
        if (rejected !== null) {
          reason = rejected;
          if (check.soft?.(rejected)) {
            if (fallback) await rm(fallback.file, { force: true });
            const file = path.join(pendingDir, `fallback-${lineIndex}${path.extname(r.audioPath)}`);
            await rename(r.audioPath, file);
            fallback = { file, r };
          } else await rm(r.audioPath, { force: true });
          continue;
        }
      }
      const row = await store(r.audioPath, r);
      if (check && paidVoice) {
        const rejected = await check.reject(await safeJoin(deps.root, ...row.filePath.split("/")), lineIndex);
        if (rejected !== null) {
          reason = rejected;
          if (check.soft?.(rejected)) { kept = row; soft.push({ index: lineIndex, reason: rejected }); }
          break; // never a second paid take by itself
        }
      }
      kept = row;
    }
    if (!kept && fallback) { // every take only failed on its words: keep the last one, the caller warns
      kept = await store(fallback.file, fallback.r);
      soft.push({ index: lineIndex, reason });
    }
    await rm(path.join(pendingDir, `line-${lineIndex}.key`), { force: true });
    fillSteps();
    if (kept) rows.push(kept);
    else bad.push({ index: lineIndex, reason });
  }
  return { rows, made, madeMicroUsd, bad, soft };
}
