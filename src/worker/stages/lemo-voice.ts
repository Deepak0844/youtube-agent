import { constants } from "node:fs";
import { copyFile, lstat, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import { lemoVoiceRequestSchema, requestOfRun } from "@/server/db/lemo-requests";
import { getLemoFilm, noteSession } from "@/server/db/lemo-films";
import { loadInrRate } from "@/server/db/system-settings";
import { youBuildVoiceRefusal } from "@/server/db/you-build";
import { lemoHelperFromEnv, type LemoHelper } from "@/server/providers/lemo-helper";
import type { Transcriber } from "@/server/providers/stt/voicestudio-stt";
import { lemoDir } from "@/server/storage/lemo-folder";
import { safeJoin } from "@/server/storage/paths";
import type { AttemptHandler } from "./attempt";
import { loadVideo, videoMoneyScopes, type StageDeps } from "./deps";
import { checkLine } from "./lemo-line-check";
import { speakLines, unsavedLines } from "./speak-lines";
import { trimmedWav } from "./voice-audio";

/**
 * On demand: the running lemo session asked for its lines (./lemo-voice). They are voiced with the film's own provider and voice and written
 * into the film's folder the way lemo's tts.py writes them: <out>/<id>.wav (24 kHz mono, silence trimmed) and <out>/dur.json.
 * The session's folder is written by an agent, so nothing in it is trusted: no links are followed and files are replaced, never written through.
 */
export function lemoVoiceAttempt(deps: StageDeps, o: { helper?: LemoHelper | null; transcriber?: () => Promise<Transcriber>; check?: typeof checkLine } = {}): AttemptHandler {
  return async (ctx) => {
    const video = await loadVideo(deps.db, ctx);
    const film = await getLemoFilm(deps.db, video.id);
    if (!film) throw new KnownFailure("This is not a lemo film.");
    const request = lemoVoiceRequestSchema.safeParse(await requestOfRun(deps.db, ctx.claim.stageRunId));
    if (!request.success) throw new KnownFailure("The voice request is not valid.");
    const { lines, out } = request.data;
    // Asked again here: a You build script can change between the request and this run.
    const refused = await youBuildVoiceRefusal(deps.db, video.id, lines);
    if (refused) throw new KnownFailure(refused);
    const aloud = lines.map((l) => l.say ?? l.text);

    // Everything that can refuse does so before anything is reserved. Every line is checked by ear (speech-to-text), so that comes first.
    const check = o.check ?? checkLine;
    if (!o.check && !o.transcriber) throw new KnownFailure("Voice lines cannot be checked: speech-to-text is not set up.");
    const transcriber = o.transcriber ? await o.transcriber() : (undefined as never); // only a test's own check goes without one
    const rate = await loadInrRate(deps.db);
    if ((film.voiceMicroUsd / 1e6) * rate >= film.capInr) throw new KnownFailure(`The ₹${film.capInr} limit for this film is used up.`);
    const choice = await deps.voiceFor({ lang: video.language, format: video.format, kind: video.kind, budgetScopes: await videoMoneyScopes(deps.db, video), override: { provider: film.voiceProvider, voice: film.voice } });
    if (!choice.provider.capability.languages.includes(video.language)) throw new KnownFailure("The chosen voice does not speak this film's language.");
    if (!deps.mix) throw new KnownFailure("ffmpeg is not set up, so the lines cannot be written.");
    const long = lines.find((_l, i) => aloud[i]!.length > choice.provider.capability.maxChars);
    if (long) throw new KnownFailure(`Line ${long.id} is too long for this voice (at most ${choice.provider.capability.maxChars} characters). Split it.`);
    const root = process.env.LEMO_FILMS_ROOT ?? "";
    const folder = await lemoDir(video.id).catch(() => { throw new KnownFailure("The films folder is not set up (LEMO_FILMS_ROOT)."); });
    const dir = await safeJoin(root, video.id, out).catch(() => { throw new KnownFailure("The output folder is not inside this film."); });
    if (dir !== path.join(folder, out) || (await lstat(dir).then((s) => !s.isDirectory(), () => false))) throw new KnownFailure("The output folder is not a plain folder inside this film.");

    // Everything not yet saved must fit in what is left: one big paid request must not run past the limit.
    const price = (text: string) => choice.provider.quote({ text, lang: video.language, voice: choice.voice, ...(choice.model && { model: choice.model }) });
    const paidVoice = aloud.some((text) => price(text) > 0);
    const quoted = (await unsavedLines(deps, video.language, choice, aloud)).reduce((sum, text) => sum + price(text), 0);
    if (((film.voiceMicroUsd + quoted) / 1e6) * rate > film.capInr) throw new KnownFailure(`These lines would cost more than this film has left of its ₹${film.capInr} limit.`);
    const helper = o.helper === undefined ? lemoHelperFromEnv() : o.helper;
    if (quoted > 0) {
      // The same limit covers the Claude session: what it has used is counted before anything is bought.
      const state = await helper?.state(video.id);
      if (!state || state.costUsd === null) throw new KnownFailure(`Paid voice needs the Claude session's cost, which cannot be read, so the ₹${film.capInr} limit cannot be checked.`);
      await noteSession(deps.db, video.id, state);
      const sessionUsd = Math.max(state.costUsd, film.sessionUsd);
      if ((sessionUsd + (film.voiceMicroUsd + quoted) / 1e6) * rate > film.capInr) throw new KnownFailure(`With what the film's Claude session has already used, these lines would pass the ₹${film.capInr} limit.`);
    }

    // Free voices get up to 3 takes of a line that fails the check; a paid one gets 1, so no money is spent without the owner.
    const warnings: Array<string | null> = [];
    let spentNow = 0;
    const lowerLimit = async () => {
      // The session may now spend only what the voice has left of the film's limit.
      const spentInr = ((film.voiceMicroUsd + spentNow) / 1e6) * rate;
      await helper?.setCap(video.id, Math.max(0, (film.capInr - spentInr) / rate));
    };
    const spokenNow = await speakLines(deps, ctx, video.language, choice, aloud, {
      maxTakes: paidVoice ? 1 : 3,
      paid: async (microUsd) => {
        spentNow += microUsd;
        await deps.db.query("update lemo_films set voice_micro_usd = voice_micro_usd + $2 where video_id = $1", [video.id, microUsd]);
      },
      reject: async (file, i) => {
        const r = await check({ mix: deps.mix!, ctx, file, expected: [aloud[i]!, lines[i]!.text], lang: video.language, transcriber });
        warnings[i] = r.warning;
        return r.problem;
      },
    }).catch(async (e: unknown) => {
      if (spentNow > 0) await lowerLimit().catch(() => {}); // the first error is the one to report
      throw e;
    });
    const { rows, made, bad } = spokenNow;
    if (bad.length) {
      if (spentNow > 0) await lowerLimit().catch(() => {});
      // A stored error is cut at 200 characters, so every failed id and what to do come first; the reasons fill what is left.
      const ids = bad.map((x) => lines[x.index]!.id);
      throw new KnownFailure(`Voice check failed: ${ids.join(", ")}. Change "say" for them and run ./lemo-voice again. ${bad.map((x, i) => `${ids[i]}: ${x.reason.slice(0, 100)}`).join("; ")}`);
    }

    await mkdir(dir, { recursive: true });
    const put = async (name: string, from: string) => {
      const to = path.join(dir, name);
      await rm(to, { force: true });
      await copyFile(from, to, constants.COPYFILE_EXCL);
    };
    const spoken: Array<{ id: string; text: string; say?: string; seconds: number; warning?: string }> = [];
    for (const [i, line] of lines.entries()) {
      const tmp = path.join(ctx.attemptDir, `lemo-${i}.wav`);
      const wav = await trimmedWav(deps.mix, ctx, await safeJoin(deps.root, ...rows[i]!.filePath.split("/")), tmp);
      await put(`${line.id}.wav`, tmp);
      await rm(tmp, { force: true });
      spoken.push({ id: line.id, text: line.text, ...(line.say && { say: line.say }), seconds: Math.round(wav * 1000) / 1000, ...(warnings[i] && { warning: warnings[i] }) });
    }
    const durations = path.join(ctx.attemptDir, "dur.json");
    await writeFile(durations, JSON.stringify(Object.fromEntries(spoken.map((l) => [l.id, l.seconds])), null, 1));
    await put("dur.json", durations);
    await rm(durations, { force: true });

    await lowerLimit();
    return { files: [], result: { out, lines: spoken, paidLines: made } };
  };
}
