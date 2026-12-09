import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import { noLinks } from "@/server/engine/mcp/work-paths";
import { ToolMessage, type McpContent, type McpTool } from "@/server/engine/mcp/protocol";
import { syncFilm } from "@/server/mango/sync";
import type { Ffmpeg } from "@/server/mango/tools";
import type { ContainerRunner } from "@/server/providers/renderer/container-runner";
import { animiJobSchema } from "./jobs";
import { createTurns, type Turns } from "./queue";
import { runAnimi } from "./runner";

// The other two hands of a stop-motion film: run one of the toolkit's fixed tools, and look at a picture it made. The AI writes the
// film folder (film/src, film/prompts, film/tools/film.py, film/sound.json); the app copies it to the film's own folder, runs the
// tool in the container there, and tells the AI what the tool printed.

export interface AnimiToolDeps {
  ctx: StageContext;
  runner: ContainerRunner;
  /** The AI's work folder (film/ inside it is what it writes). */
  workDir: string;
  /** The film's own folder, where the tools run and keep what they make. */
  filmDir: string;
  ffmpeg: Ffmpeg;
  workerId?: string;
  /** Pictures this run may look at; every picture is re-read by all later replies. */
  maxPictures?: number;
  onTool?(tool: string): void;
  /** Shared with the picture maker. */
  turns?: Turns;
}

/** A film has many pictures: more than the browser films' folders hold. */
export const SYNC = { maxFiles: 400, maxBytes: 400 * 1024 * 1024 };
const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
const NAME = "[a-z0-9][a-z0-9_-]{0,40}";
/** What the AI may look at: the tools' sheets and stills in the film's folder, and the pictures it made itself. */
const LOOKABLE = new RegExp(`^(work/(board\\.jpg|board_p\\d{1,2}\\.jpg|check_${NAME}\\.jpg|cells_${NAME}\\.jpg|still_\\d{3}\\.png|selfcheck_(frames|cuts)\\.jpg|liveness\\.png|bookends_(head|tail)\\.jpg)|src/${NAME}\\.png)$`);
const say = (text: string): McpContent[] => [{ type: "text", text }];

/** What the tool made that the AI edits or reads as text: copied into its folder (tools/film.py and sound.json only the first time). */
async function mirror(a: { workDir: string; filmDir: string; changed: string[] }): Promise<void> {
  for (const rel of a.changed) {
    const first = rel === "tools/film.py" || rel === "sound.json";
    const built = /^prompts\/[a-z0-9_-]+\.txt$/.test(rel) && !rel.endsWith(".slots.txt");
    if (!first && !built) continue;
    const to = path.join(a.workDir, "film", rel);
    if (first && (await stat(to).catch(() => null))) continue;
    await noLinks(a.workDir, to);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(path.join(a.filmDir, rel), to);
  }
}

export function animiTools(d: AnimiToolDeps): McpTool[] {
  let looked = 0;
  const turns = d.turns ?? createTurns(); // one tool at a time: they share the film folder (and the picture maker's turns)
  const serial = <T>(fn: () => Promise<T>): Promise<T> =>
    turns.next(fn).catch((e: unknown) => {
      if (e instanceof ToolMessage) throw e;
      if (e instanceof KnownFailure) throw new ToolMessage(e.message);
      throw e;
    });

  const run = async (args: unknown): Promise<McpContent[]> => {
    const job = animiJobSchema.safeParse(args);
    if (!job.success) {
      const first = job.error.issues[0];
      throw new ToolMessage(`That is not one of the animi tools: ${first ? `${first.path.join(".") || "tool"}: ${first.message}` : "unknown request"}.`.slice(0, 300));
    }
    d.onTool?.(job.data.tool);
    await syncFilm(d.workDir, d.filmDir, SYNC);
    const r = await runAnimi(d.ctx, { runner: d.runner, filmDir: d.filmDir, job: job.data, ...(d.workerId !== undefined && { workerId: d.workerId }) });
    await mirror({ workDir: d.workDir, filmDir: d.filmDir, changed: r.changed });
    const shown = r.changed.filter((f) => !f.startsWith("work/cells/")).slice(0, 30);
    return say(`${job.data.tool} done.\n${r.tail.join("\n")}\nMade or changed: ${shown.join(", ") || "nothing new"}${r.changed.length > shown.length ? ` (and ${r.changed.length - shown.length} more)` : ""}.`.slice(0, 3000));
  };

  const look = async (args: unknown): Promise<McpContent[]> => {
    const file = typeof args === "object" && args !== null ? (args as Record<string, unknown>).file : undefined;
    if (typeof file !== "string" || !LOOKABLE.test(file)) throw new ToolMessage("file is a sheet or still the tools made (work/board_p1.jpg, work/check_<sheet>.jpg, work/cells_<prefix>.jpg, work/still_000.png, work/selfcheck_frames.jpg, work/liveness.png) or a picture you made (src/<name>.png).");
    const left = (d.maxPictures ?? 60) - looked;
    if (left < 1) throw new ToolMessage("This run has no pictures left to look at. Finish with what you have seen.");
    // The AI's own pictures are in its folder until the next tool run copies them; the tools' sheets are in the film's folder.
    const from = file.startsWith("src/") ? path.join(d.workDir, "film", file) : path.join(d.filmDir, file);
    await noLinks(file.startsWith("src/") ? d.workDir : d.filmDir, from);
    if (!(await stat(from).catch(() => null))?.isFile()) throw new ToolMessage(`There is no ${file} yet.`);
    const dir = await mkdtemp(path.join(tmpdir(), "animi-look-"));
    try {
      const small = path.join(dir, "look.jpg");
      // A see-through picture is shown on grey, so its edges can be judged.
      await d.ffmpeg(["-y", "-v", "error", "-protocol_whitelist", "file", "-f", "image2", "-i", from, "-vf", "split[a][b];[a]drawbox=c=0x909090@1:t=fill[bg];[bg][b]overlay=format=auto,scale='min(1400,iw)':-2", "-frames:v", "1", "-q:v", "4", small]);
      const bytes = await readFile(small);
      if (bytes.length > MAX_PICTURE_BYTES) throw new ToolMessage("That picture is too big to show.");
      looked += 1;
      return [...say(`${file}. Pictures left in this run: ${(d.maxPictures ?? 60) - looked}.`), { type: "image", data: bytes.toString("base64"), mimeType: "image/jpeg" }];
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };

  return [
    {
      name: "animi",
      description: "Run one fixed tool of the stop-motion toolkit on the film folder: styles, init (sets up the folder, sound sheet and tools/film.py), prompt (builds film/prompts/<slots>.txt from film/prompts/<slots>.slots.txt), check and slice and anchors (prepare a sheet from film/src), lint, board, still, render (the whole film), live and selfcheck (review the rendered film). Everything you wrote under film/ is copied first. What it printed comes back; the sheets it makes are seen with the look tool.",
      inputSchema: z.toJSONSchema(animiJobSchema) as Record<string, unknown>,
      run: (args) => serial(() => run(args)),
    },
    {
      name: "look",
      description: "Look at one picture: a sheet or still the animi tool made, or a picture you made with make_picture. See-through pictures are shown on grey. It uses one of this run's limited looks.",
      inputSchema: { type: "object", properties: { file: { type: "string" } }, required: ["file"], additionalProperties: false },
      run: (args) => serial(() => look(args)),
    },
  ];
}
