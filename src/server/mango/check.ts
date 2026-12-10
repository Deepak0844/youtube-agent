import { copyFile, lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import type { Transcriber } from "@/server/providers/stt/voicestudio-stt";
import { RendererUnavailable } from "./blender-renderer";
import { NotProcessedError } from "@/server/core/error-class";
import { copyRegular, openRegular } from "@/server/storage/regular-file";
import type { MangoSize } from "./jobs";
import { notSpoken } from "./read-time";
import { syncFilm } from "./sync";
import type { Ffmpeg, FilmToolDeps } from "./tools";
import { approvedProblem, parseLines, type FilmLine } from "./voice";
import { filmOverlaps } from "./overlap";

// The app renders the finished film itself and checks it (DIRECTOR.md section 11): length, loudness, black stretches,
// reading time, the narration as heard on the final mix, and no sign-off. What fails goes to the AI's one fix round.

export interface CheckDeps {
  ctx: StageContext;
  renderer: FilmToolDeps["renderer"];
  videoId: string;
  filmDir: string;
  workDir: string;
  /** Where the finished film and its files are put. */
  outDir: string;
  size: MangoSize;
  seconds: [number, number];
  lang: "en" | "ta";
  narration: string;
  /** The narration the owner approved. When given, it is what the speech is compared with, and film/lines.json must match it. */
  approvedLines?: readonly FilmLine[];
  /** Limits for copying the AI's folder to the film folder, where the default is too small (a stop-motion film holds many pictures). */
  sync?: Parameters<typeof syncFilm>[2];
  /** Lines added to the film's credits file (a toolkit's licence asks for its name). */
  credits?: readonly string[];
  /** Lays the channel's watermark on the finished file. Absent = the channel has none. */
  stamp?(file: string): Promise<void>;
  /** What the studio's final Check would block in the finished file: the AI's fix round has to hear of it. */
  blocking?(file: string): Promise<string[]>;
  /** Anything in 3D uses ./app/captions.js; allow window.TEXTS returning [] when no extra labels exist. */
  allowNoTexts?: boolean;
  transcriber: Transcriber;
  ffmpeg: Ffmpeg;
}

const FPS = 24;
// The upstream project's sign-off (its name is not written out here) and the model line its demos carry.
const SIGN_OFF = new RegExp(`(${["le", "mo"].join("")}|upstream) ?lab|opus 5\\.5`, "i");
const LENGTH_SLACK_S = 5;
const HEARD_SHARE = 0.8;

const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** An .srt from the film's cues ([{t0, t1, text}]), overlaps cut at the next line's start; null when the list is not usable. */
/** Letters, vowel signs and digits only, so punctuation and line breaks never count. */
const letters = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");

export function srtOf(text: string): string | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 500) return null;
  const cues = raw as Array<{ t0?: unknown; t1?: unknown; text?: unknown }>;
  if (!cues.every((c) => typeof c.t0 === "number" && typeof c.t1 === "number" && c.t0 >= 0 && c.t1 > c.t0 && typeof c.text === "string" && c.text.trim() !== "")) return null;
  const sorted = (cues as Array<{ t0: number; t1: number; text: string }>).slice().sort((a, b) => a.t0 - b.t0);
  const at = (s: number) => {
    const ms = Math.round(s * 1000);
    const two = (n: number) => String(n).padStart(2, "0");
    return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, "0")}`;
  };
  return sorted.map((c, i) => `${i + 1}\n${at(c.t0)} --> ${at(Math.min(c.t1, sorted[i + 1]?.t0 ?? c.t1))}\n${c.text.replace(/\s*\n\s*/g, " ").trim()}\n`).join("\n");
}

async function readPlain(file: string, max = 512 * 1024): Promise<string | null> {
  const fh = await openRegular(file).catch(() => null);
  if (!fh) return null;
  try {
    return (await fh.stat()).size > max ? null : await fh.readFile("utf8");
  } finally {
    await fh.close();
  }
}

async function signOffs(dir: string, rel = ""): Promise<string[]> {
  const found: string[] = [];
  for (const e of await readdir(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) found.push(...(await signOffs(dir, r)));
    else if (e.isFile() && e.name !== "CREDITS" && e.name !== "LICENSE" && /\.(html|js|json|css|py|md|txt)$/.test(e.name) && SIGN_OFF.test((await readPlain(path.join(dir, r), 2 * 1024 * 1024)) ?? "")) found.push(r);
  }
  return found;
}

export async function renderAndCheck(d: CheckDeps): Promise<{ finalPath: string; failures: string[] }> {
  const failures: string[] = [];
  const job = (j: Parameters<CheckDeps["renderer"]["run"]>[1]["job"]) => d.renderer.run(d.ctx, { videoId: d.videoId, size: d.size, job: j });
  await mkdir(d.outDir, { recursive: true });
  const out = path.join(d.outDir, "final.mp4");
  await rm(out, { force: true });
  let dur: number;
  try {
    await syncFilm(d.workDir, d.filmDir, d.sync);
    await job({ kind: "events" });
    dur = Number((JSON.parse((await readPlain(path.join(d.filmDir, "events.json"))) ?? "{}") as { dur?: unknown }).dur);
    if (!(dur > 0 && dur <= 600)) throw new KnownFailure("window.DUR must be the film's length in seconds (at most 600).");
    await job({ kind: "video", fps: FPS, workers: 3 });
    const read = await job({ kind: "readcheck" });
    const bad = read.lines.filter((l) => l.startsWith("BAD"));
    const late = notSpoken(bad, d.approvedLines);
    const noExtraLabels = d.allowNoTexts && read.code === 2 && !bad.length && read.lines.some((l) => /never returned any text/i.test(l));
    if (read.code !== 0 && !noExtraLabels && (late.length || !bad.length)) failures.push(`reading time: ${late.slice(0, 10).join("; ") || read.lines.slice(-3).join(" | ")}`.slice(0, 900));
    const { finalPath } = await d.renderer.finish(d.ctx, d.videoId, { fps: FPS, grain: 0 });
    await copyRegular(finalPath, out);
  } catch (e) {
    // A Mac that cannot draw is no fault of the film: it must not reach the AI's fix round.
    // A helper that stopped or could not run the job is no fault of the film: no AI fix round is paid for it.
    if (!(e instanceof KnownFailure) || e instanceof RendererUnavailable || e instanceof NotProcessedError) throw e;
    return { finalPath: "", failures: [e.message] };
  }

  // Outside the catch above on purpose: a mark that cannot be added is no fault of the film, so no fix round is paid for.
  await d.stamp?.(out);
  if (d.blocking) failures.push(...(await d.blocking(out)));
  let narration = d.narration;
  if (d.approvedLines) {
    narration = d.approvedLines.map((l) => l.say ?? l.text).join(" ");
    let why: string | null;
    try {
      why = approvedProblem(parseLines((await readPlain(path.join(d.workDir, "film", "lines.json"))) ?? "[]"), d.approvedLines);
    } catch (e) {
      if (!(e instanceof KnownFailure)) throw e;
      why = e.message;
    }
    if (why) failures.push(`film/lines.json does not match the approved lines: ${why}`);
  }
  if (dur < d.seconds[0] - LENGTH_SLACK_S || dur > d.seconds[1] + LENGTH_SLACK_S) failures.push(`the film is ${Math.round(dur)} s long; the brief asks for ${d.seconds[0]} to ${d.seconds[1]} s`);
  failures.push(...(await filmOverlaps(d.filmDir)).slice(0, 5));
  const loud = await d.ffmpeg(["-nostats", "-i", out, "-vn", "-af", "ebur128", "-f", "null", "-"]);
  const lufs = Number([...loud.matchAll(/\bI:\s+(-?[\d.]+) LUFS/g)].at(-1)?.[1]);
  if (!(lufs >= -15 && lufs <= -13)) failures.push(`loudness is ${Number.isFinite(lufs) ? lufs : "unknown"} LUFS; it must be about -14`);
  const black = await d.ffmpeg(["-nostats", "-i", out, "-an", "-vf", "blackdetect=d=0.4:pix_th=0.03", "-f", "null", "-"]);
  for (const m of [...black.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].slice(0, 5)) failures.push(`the picture is black from ${m[1]} to ${m[2]} s`);

  if (d.lang === "en") {
    const wav = path.join(d.ctx.attemptDir, "heard.wav");
    await d.ffmpeg(["-y", "-v", "error", "-i", out, "-vn", "-ac", "1", "-ar", "16000", wav]);
    const heard = new Map<string, number>();
    for (const w of (await d.transcriber.transcribe(await readFile(wav), d.lang, d.ctx.signal)).flatMap((x) => words(x.word))) heard.set(w, (heard.get(w) ?? 0) + 1);
    const said = words(narration);
    let got = 0;
    for (const w of said) if ((heard.get(w) ?? 0) > 0) { got++; heard.set(w, heard.get(w)! - 1); }
    if (said.length > 0 && got / said.length < HEARD_SHARE) failures.push(`only ${Math.round((100 * got) / said.length)}% of the narration words are heard on the final mix: the music or effects cover the voice, or lines are missing`);
    await rm(wav, { force: true });
  }
  for (const f of (await signOffs(path.join(d.workDir, "film"))).slice(0, 5)) failures.push(`there is a sign-off in ${f}: a user's film carries none`);

  // The film's papers, beside it.
  const cues = await readPlain(path.join(d.filmDir, "cues.json"));
  const srt = cues === null ? null : srtOf(cues);
  if (srt) await writeFile(path.join(d.outDir, "subtitles.srt"), srt);
  else failures.push("film/cues.json is missing or not a list of {t0, t1, text}: the subtitle file cannot be made");
  // The drawing code types its own captions: they must say what the voice says.
  if (srt && d.approvedLines) {
    const shown = letters((JSON.parse(cues!) as Array<{ t0: number; text: string }>).sort((a, b) => a.t0 - b.t0).map((c) => c.text).join(""));
    const lost = d.approvedLines.find((l) => !shown.includes(letters(l.text)));
    if (lost) failures.push(`the captions do not match the approved line ${lost.id}: show "${lost.text}" word for word, in the page and in film/cues.json`);
  }
  const treatment = await readPlain(path.join(d.filmDir, "TREATMENT.md"));
  if (treatment !== null) await writeFile(path.join(d.outDir, "TREATMENT.md"), treatment);
  const fontCredits = await Promise.all((await readdir(path.join(d.filmDir, "fonts")).catch(() => [])).filter((f) => /^CREDITS-[A-Za-z0-9]+\.txt$/.test(f)).sort().map((f) => readPlain(path.join(d.filmDir, "fonts", f))));
  await writeFile(path.join(d.outDir, "CREDITS"), [(await readPlain(path.join(d.filmDir, "CREDITS"))) ?? "", ...fontCredits.filter((c): c is string => !!c), ...(d.credits ?? [])].join("\n").trim() + "\n");
  try {
    const t = Math.round(dur * 0.35 * 10) / 10;
    const poster = (await job({ kind: "stills", times: [t] })).files[0];
    if (poster && (await lstat(path.join(d.filmDir, poster))).isFile()) await copyFile(path.join(d.filmDir, poster), path.join(d.outDir, "poster.jpg"));
  } catch (e) {
    if (!(e instanceof KnownFailure)) throw e;
    failures.push(`the poster frame could not be drawn: ${e.message}`.slice(0, 400));
  }
  return { finalPath: out, failures };
}
