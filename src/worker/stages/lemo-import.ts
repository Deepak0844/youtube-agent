import { open, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import { clipTitle } from "@/server/core/clip-inherit";
import { draftClaims } from "@/server/core/evidence-edit";
import { scriptSchema } from "@/server/core/script-contract";
import { leastUsedMusic, markUsed } from "@/server/db/audio-library";
import { spokenLines } from "@/server/db/lemo-requests";
import { getLemoFilm } from "@/server/db/lemo-films";
import { youBuildImportRefusal } from "@/server/db/you-build";
import { lemoDir } from "@/server/storage/lemo-folder";
import { runMediaTool } from "@/server/render/mix";
import { probeVideo, ProbeError } from "@/server/render/probe";
import { copyRegular } from "@/server/storage/regular-file";
import { safeJoin } from "@/server/storage/paths";
import { sha256File, type AttemptHandler } from "./attempt";
import { loadVideo, type StageDeps } from "./deps";

export const NO_FILM = "No finished film yet: out/final.mp4 is missing or not a complete video.";

/** True when the file starts like an MP4. Anything else (a playlist naming other files, say) is never handed to ffmpeg. */
async function looksLikeMp4(file: string): Promise<boolean> {
  const fh = await open(file, "r");
  try {
    const head = Buffer.alloc(12);
    await fh.read(head, 0, 12, 0);
    return head.toString("latin1", 4, 8) === "ftyp";
  } finally {
    await fh.close();
  }
}

const MAX_EVIDENCE_BYTES = 200_000;

/** The session's out/evidence.json as claims for the Evidence tab. Optional: missing, linked, too big or unreadable means no claims. */
async function sessionClaims(videoId: string, copyTo: string): Promise<Array<Record<string, unknown>>> {
  try {
    await copyRegular(await safeJoin(process.env.LEMO_FILMS_ROOT ?? "", videoId, "out", "evidence.json"), copyTo, MAX_EVIDENCE_BYTES);
    return draftClaims(JSON.parse(await readFile(copyTo, "utf8")));
  } catch {
    return [];
  } finally {
    await rm(copyTo, { force: true });
  }
}

/** App music under the film's own sound: looped to the film's length, ducked while the film speaks, one loudness step. */
function musicArgs(film: string, music: string, out: string, seconds: number, hasAudio: boolean): string[] {
  const finish = "loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000";
  const graph = hasAudio
    ? `[0:a]asplit=2[vo][key];[1:a]volume=-12dB[bed];[bed][key]sidechaincompress=threshold=0.03:ratio=9:attack=20:release=300[ducked];[vo][ducked]amix=inputs=2:normalize=0:duration=first,${finish}[out]`
    : `[1:a]${finish}[out]`;
  return ["-nostdin", "-hide_banner", "-y", "-protocol_whitelist", "file", "-i", film, "-protocol_whitelist", "file", "-stream_loop", "-1", "-i", music,
    "-filter_complex", graph, "-map", "0:v", "-map", "[out]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", String(seconds), "-movflags", "+faststart", out];
}

/**
 * On demand ("Film is done"): copies the session's out/final.mp4 into the video, adds app music if the film asked for it, and writes what the
 * normal gates need (script, beats, evidence, captions) from the lines the film actually spoke. It approves nothing: the owner then approves
 * the narration, QA checks the file, and the usual video and publish gates apply. The script carries the film's hash, so a new film voids both.
 */
export function lemoImportAttempt(deps: StageDeps): AttemptHandler {
  return async (ctx) => {
    const video = await loadVideo(deps.db, ctx);
    const film = await getLemoFilm(deps.db, video.id);
    if (!film) throw new KnownFailure("This is not a lemo film.");
    const refused = await youBuildImportRefusal(deps.db, video.id);
    if (refused) throw new KnownFailure(refused);
    const final = path.join(ctx.attemptDir, "final.mp4");
    const raw = path.join(ctx.attemptDir, "session.mp4");
    const source = await lemoDir(video.id)
      .then(() => safeJoin(process.env.LEMO_FILMS_ROOT ?? "", video.id, "out", "final.mp4"))
      .catch(() => { throw new KnownFailure(NO_FILM); });
    await copyRegular(source, raw).catch(() => { throw new KnownFailure(NO_FILM); });
    if (!(await looksLikeMp4(raw))) throw new KnownFailure(NO_FILM);
    const probed = await (deps.probe ?? probeVideo)(raw, ctx.signal, { storageRoot: deps.root, attemptDir: ctx.attemptDir }).catch((e: unknown) => {
      if (e instanceof ProbeError) throw new KnownFailure(NO_FILM);
      throw e;
    });

    if (film.music === "app") {
      const track = await leastUsedMusic(deps.db);
      if (!track || !deps.mix) throw new KnownFailure("The audio library has no music. Add a music track, or ask lemo for its own music.");
      const file = await safeJoin(deps.mix.audioRoot, ...track.filePath.split("/"));
      await runMediaTool(deps.mix, ctx, "ffmpeg", musicArgs(raw, file, final, probed.durationS, probed.hasAudio), "Adding the music");
      await markUsed(deps.db, track.id, video.id);
    } else {
      await copyRegular(raw, final);
    }
    await rm(raw, { force: true });

    const topic = (await deps.db.query<{ topic: string }>("select topic from videos where id = $1", [video.id])).rows[0]!.topic;
    const spoken = await spokenLines(deps.db, video.id);
    let at = 0;
    // `spoken_as` is part of what the owner approves: the voice may have been given other words than the ones shown.
    const lines: Array<{ text: string; say?: string; seconds: number }> = spoken.length > 0 ? spoken : [{ text: topic, seconds: probed.durationS }];
    const beats = lines.map((l, i) => ({ id: `b${i + 1}`, text: l.text, ...(l.say && l.say !== l.text && { spoken_as: l.say }), est_start: at, est_end: (at += l.seconds) }));
    const script = { narration: beats.map((b) => b.text).join(" "), beats, title: clipTitle(topic), evidence: [] };
    if (!scriptSchema.safeParse(script).success) throw new KnownFailure("The film's narration could not be saved as a script.");
    const claims = await sessionClaims(video.id, path.join(ctx.attemptDir, "session-evidence.json"));
    const sha = await sha256File(final);
    await deps.db.query("update lemo_films set film_sha256 = $2 where video_id = $1", [video.id, sha]);
    return {
      files: ["final.mp4"],
      content: [
        { kind: "script", body: { ...script, film_sha256: sha } },
        { kind: "beats", body: { beats } },
        { kind: "evidence", body: { claims } }, // not verified: only the owner's Save and verify does that
        { kind: "captions", body: { timings_kind: "estimated", words: [], needs_check: false, flags: [], approximate: false } },
      ],
      result: { seconds: probed.durationS, spokenLines: spoken.length, music: film.music, claims: claims.length },
    };
  };
}
