import { readFile } from "node:fs/promises";
import path from "node:path";

// Two voice lines must never play at once: the drawing code picks when each line starts, so it is checked in plain code.

const SLACK_S = 0.05;
const round = (t: number): number => Math.round(t * 100) / 100;

export function overlaps(starts: Record<string, number>, durations: Record<string, number>): string[] {
  const lines = Object.entries(starts).sort((a, b) => a[1] - b[1]);
  return lines.slice(1).flatMap(([id, start], i) => {
    const [before, from] = lines[i]!;
    const end = from + (durations[before] ?? 0);
    return durations[before] && end - start > SLACK_S ? [`voice line ${id} starts ${round(end - start)} s before ${before} ends: start it at ${round(end)} s or later`] : [];
  });
}

/** The same, read from a film's folder; nothing when the folder cannot say. */
export async function filmOverlaps(filmDir: string): Promise<string[]> {
  const json = (name: string) => readFile(path.join(filmDir, name), "utf8").then((t) => JSON.parse(t) as unknown, () => null).catch(() => null);
  const starts = ((await json("events.json")) as { lines?: Record<string, number> } | null)?.lines;
  const durations = (await json("voice/dur.json")) as Record<string, number> | null;
  return starts && durations ? overlaps(starts, durations) : [];
}
