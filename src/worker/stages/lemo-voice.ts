import { constants } from "node:fs";
import { copyFile, lstat, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import { lemoVoiceRequestSchema, requestOfRun } from "@/server/db/lemo-requests";
import { getLemoFilm } from "@/server/db/lemo-films";
import { loadInrRate } from "@/server/db/system-settings";
import { youBuildVoiceRefusal } from "@/server/db/you-build";
import { lemoHelperFromEnv, type LemoHelper } from "@/server/providers/lemo-helper";
import { lemoDir } from "@/server/storage/lemo-folder";
import { safeJoin } from "@/server/storage/paths";
import type { AttemptHandler } from "./attempt";
import { loadVideo, videoMoneyScopes, type StageDeps } from "./deps";
import { speakLines } from "./speak-lines";
import { trimmedWav } from "./voice-audio";

/**
 * On demand: the running lemo session asked for its lines (./lemo-voice). They are voiced with the film's own provider and voice and written
 * into the film's folder the way lemo's tts.py writes them: <out>/<id>.wav (24 kHz mono, silence trimmed) and <out>/dur.json.
 * The session's folder is written by an agent, so nothing in it is trusted: no links are followed and files are replaced, never written through.
 */
export function lemoVoiceAttempt(deps: StageDeps, o: { helper?: LemoHelper | null } = {}): AttemptHandler {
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

    // Everything that can refuse does so before anything is reserved.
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

    // The whole request must fit in what is left (estimated as if every line were new): one big paid request must not run past the limit.
    const quoted = aloud.reduce((sum, text) => sum + choice.provider.quote({ text, lang: video.language, voice: choice.voice, ...(choice.model && { model: choice.model }) }), 0);
    if (((film.voiceMicroUsd + quoted) / 1e6) * rate > film.capInr) throw new KnownFailure(`These lines would cost more than this film has left of its ₹${film.capInr} limit.`);

    const { rows, made, madeMicroUsd } = await speakLines(deps, ctx, video.language, choice, aloud);
    if (madeMicroUsd > 0) await deps.db.query("update lemo_films set voice_micro_usd = voice_micro_usd + $2 where video_id = $1", [video.id, madeMicroUsd]);

    await mkdir(dir, { recursive: true });
    const put = async (name: string, from: string) => {
      const to = path.join(dir, name);
      await rm(to, { force: true });
      await copyFile(from, to, constants.COPYFILE_EXCL);
    };
    const spoken: Array<{ id: string; text: string; say?: string; seconds: number }> = [];
    for (const [i, line] of lines.entries()) {
      const tmp = path.join(ctx.attemptDir, `lemo-${i}.wav`);
      const wav = await trimmedWav(deps.mix, ctx, await safeJoin(deps.root, ...rows[i]!.filePath.split("/")), tmp);
      await put(`${line.id}.wav`, tmp);
      await rm(tmp, { force: true });
      spoken.push({ id: line.id, text: line.text, ...(line.say && { say: line.say }), seconds: Math.round(wav * 1000) / 1000 });
    }
    const durations = path.join(ctx.attemptDir, "dur.json");
    await writeFile(durations, JSON.stringify(Object.fromEntries(spoken.map((l) => [l.id, l.seconds])), null, 1));
    await put("dur.json", durations);
    await rm(durations, { force: true });

    // The session may now spend only what the voice has left of the film's limit.
    const spentInr = ((film.voiceMicroUsd + madeMicroUsd) / 1e6) * rate;
    await (o.helper === undefined ? lemoHelperFromEnv() : o.helper)?.setCap(video.id, Math.max(0, (film.capInr - spentInr) / rate));
    return { files: [], result: { lines: spoken, paidLines: made } };
  };
}
