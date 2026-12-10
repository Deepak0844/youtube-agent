import path from "node:path";
import { z } from "zod";
import { openRegular } from "../storage/regular-file";
import { wordCaptions, type WordCaption } from "./word-captions";

// The word captions and subtitle cues of a 3D film, for both drawers. Relative imports: the render helper loads this
// file too, and it has no "@/" paths.
// SECURITY CONTROL: lines.json is the AI's and the starts come from the film's own code. Read as plain files within a
// size limit and checked before use. What is wrong is said by name, so the AI can fix the film.

const MAX_FILE = 1024 * 1024;
const linesSchema = z.array(z.object({ id: z.string().max(40), text: z.string().max(300) })).max(60);
const durationsSchema = z.record(z.string(), z.number().positive().max(600));
const wordsSchema = z.record(z.string(), z.array(z.object({ word: z.string().max(100), startS: z.number().finite(), endS: z.number().finite() })).max(500));

/** The word captions and the subtitle cues of a film whose LINES say when each voice line starts. */
export async function spokenCaptions(filmDir: string, dur: number, starts: Record<string, number>, filmName = "film.py", most?: 1 | 3, strictEnd = false): Promise<{ words: WordCaption[]; cues: Array<{ t0: number; t1: number; text: string }> }> {
  async function read<T>(file: string, schema: z.ZodType<T>, missing: string): Promise<T> {
    try {
      const fh = await openRegular(file);
      try {
        if ((await fh.stat()).size <= MAX_FILE) return schema.parse(JSON.parse(await fh.readFile("utf8")));
      } finally {
        await fh.close();
      }
    } catch { /* told below */ }
    throw new Error(`${filmName} gives LINES, but ${missing}`);
  }
  const lines = await read(path.join(filmDir, "lines.json"), linesSchema, "film/lines.json cannot be read.");
  const ids = lines.map((l) => l.id);
  const unknown = Object.keys(starts).find((id) => !ids.includes(id));
  if (unknown !== undefined) throw new Error(`${filmName}'s LINES names "${unknown}", which is not in lines.json (its ids: ${ids.join(", ")}).`);
  const voiceFirst = "the voice is not there: run voice_lines() first.";
  const durations = await read(path.join(filmDir, "voice", "dur.json"), durationsSchema, voiceFirst);
  const words = await read(path.join(filmDir, "voice", "words.json"), wordsSchema, voiceFirst);
  for (const id of ids) {
    if (!Object.hasOwn(starts, id)) throw new Error(`${filmName}'s LINES has no start for "${id}": give every line of lines.json.`);
    if (starts[id]! >= dur) throw new Error(`${filmName}'s LINES starts "${id}" after the film ends (DUR ${dur}).`);
    if (!Object.hasOwn(durations, id)) throw new Error(`${filmName}'s LINES names "${id}", which has no voice yet: run voice_lines() first.`);
    if (strictEnd && starts[id]! + durations[id]! > dur + 0.05) throw new Error(`${filmName}'s LINES ends "${id}" at ${(starts[id]! + durations[id]!).toFixed(2)}s, after DUR ${dur}s.`);
  }
  const order = [...lines].sort((a, b) => starts[a.id]! - starts[b.id]!);
  return {
    words: wordCaptions({ lines, starts, words, durations, ...(most && { most }) }).filter((w) => w.t0 < dur).map((w) => ({ ...w, t1: Math.min(w.t1, dur) })),
    cues: order
      .map((l, i) => ({ t0: starts[l.id]!, t1: Math.min(starts[l.id]! + durations[l.id]!, order[i + 1] ? starts[order[i + 1]!.id]! : dur, dur), text: l.text }))
      .filter((c) => c.t1 > c.t0),
  };
}
