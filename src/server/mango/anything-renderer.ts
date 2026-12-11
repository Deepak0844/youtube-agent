import { copyFile, cp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { KnownFailure } from "@/server/core/paid-call";
import type { StageContext } from "@/server/core/stage-handler";
import type { ContainerRunner } from "@/server/providers/renderer/container-runner";
import { openRegular } from "@/server/storage/regular-file";
import { LINE_ID } from "./blender-jobs";
import { filmDirOf } from "./film-folder";
import type { MangoRequest } from "./jobs";
import { mangoRenderer, type Drawn, type Helper } from "./renderer";
import { spokenCaptions } from "./spoken-captions";

// A free-form 3D film's drawer: the AI's own web page, drawn as every Mango film is, with the app's captions code and models
// put beside it and its captions made from the line starts the page gives.
// SECURITY CONTROL: app/ is written anew before every job, over whatever is there, and what the page says about itself
// (events.json) is checked before anything uses it.

const STARTER = path.resolve("engine-kit/anything-3d/starter");
const OPEN = path.resolve("engine-kit/anything-3d");
/** The kit and guide of each version. Kit 1 is frozen: films made before kit 2 keep their look when redrawn or fixed. */
export const kitDirs = (version: 1 | 2): { kit: string; guide: string } =>
  version === 1 ? { kit: path.join(OPEN, "kit-v1"), guide: path.join(OPEN, "GUIDE-v1.md") } : { kit: path.join(OPEN, "kit"), guide: path.join(OPEN, "GUIDE.md") };
/** A film's kit version: a language version follows its main film; a film saved before versions existed is kit 1. */
export const kitVersionOf = (state: { kit?: 2 }, main: { kit?: 2 } | null): 1 | 2 => ((main ?? state).kit === 2 ? 2 : 1);
const LIBRARY = path.resolve("engine-kit/cartoon-world");
const MAX_FILE = 512 * 1024;
const pageSchema = z.object({ dur: z.number().finite().positive().max(600), ev: z.array(z.record(z.string(), z.unknown())).max(2000), labels: z.record(z.string(), z.unknown()).optional() });
const LABEL_ID = /^[a-z0-9_-]{1,40}$/;

type Drawer = Pick<ReturnType<typeof mangoRenderer>, "run" | "finish">;

async function lay(filmDir: string, version: 1 | 2): Promise<void> {
  const KIT = kitDirs(version).kit;
  const app = path.join(filmDir, "app");
  await rm(app, { recursive: true, force: true }); // a link in the way is removed, never written through
  await cp(path.join(STARTER, "captions.js"), path.join(app, "captions.js"));
  await cp(path.join(KIT, "real.js"), path.join(app, "real.js"));
  await cp(path.join(KIT, "sets.js"), path.join(app, "sets.js"));
  if (version === 2) for (const f of ["parts.js", "action.js", "labels.js"]) await cp(path.join(KIT, f), path.join(app, f));
  await cp(path.join(KIT, "assets"), path.join(app, "kit", "assets"), { recursive: true });
  await cp(path.join(LIBRARY, "models"), path.join(app, "models"), { recursive: true });
  await cp(path.join(LIBRARY, "catalog.json"), path.join(app, "catalog.json"));
}

/** The subject's pieces page in `dir` (made anew): the kit-2 app, the pieces page as index.html, the model and its numbered pieces. */
export async function layPiecesPage(dir: string, glbFile: string, pieces: ReadonlyArray<{ n: number; node: number }>): Promise<void> {
  await rm(dir, { recursive: true, force: true });
  await lay(dir, 2);
  await cp(path.join(OPEN, "pieces", "index.html"), path.join(dir, "index.html"));
  await copyFile(glbFile, path.join(dir, "subject.glb"));
  await writeFile(path.join(dir, "pieces.json"), JSON.stringify(pieces.map((p) => ({ n: p.n, node: p.node }))));
}

async function write(filmDir: string, name: string, body: unknown): Promise<void> {
  await rm(path.join(filmDir, name), { recursive: true, force: true });
  await writeFile(path.join(filmDir, name), JSON.stringify(body), { flag: "wx" });
}

/** What the page said, checked; then events.json, words.json and cues.json written from it. */
async function describe(filmDir: string): Promise<void> {
  const wrong = (why: string) => new KnownFailure(`The page's DUR, EV or LINES are not right: ${why}`.slice(0, 500));
  const fh = await openRegular(path.join(filmDir, "events.json"));
  let raw: unknown;
  try {
    if ((await fh.stat()).size > MAX_FILE) throw wrong("window.EV is too big");
    raw = JSON.parse(await fh.readFile("utf8"));
  } finally {
    await fh.close();
  }
  const said = pageSchema.safeParse(raw);
  if (!said.success) throw wrong("window.DUR must be the film's length in seconds (at most 600) and window.EV a list");
  const { dur } = said.data;
  const lines: Record<string, number> = {};
  const sounds: unknown[] = [];
  for (const e of said.data.ev) {
    if (e.type !== "line") sounds.push(e);
    else if (typeof e.id !== "string" || !LINE_ID.test(e.id) || typeof e.t !== "number" || !(e.t >= 0)) throw wrong('a LINES entry is {type:"line", id, t}: id in small letters, numbers, - and _, t in seconds');
    else lines[e.id] = e.t;
  }
  if (!Object.keys(lines).length) throw wrong('window.EV gives no LINES: add {type:"line", id, t} for the second each voice line starts');
  const spoken = await spokenCaptions(filmDir, dur, lines, "the page", 1, true).catch((e: Error) => { throw new KnownFailure(e.message.slice(0, 500)); });
  // The part names the page gave through label(): a language version translates these.
  const texts: Array<{ id: string; text: string }> = [];
  for (const [id, text] of Object.entries(said.data.labels ?? {}).slice(0, 200)) {
    if (!LABEL_ID.test(id) || typeof text !== "string" || !text.trim() || text.length > 200) throw wrong("a part name from label(id, words) needs an id in small letters, numbers, - and _ and at most 200 characters of words");
    texts.push({ id, text });
  }
  await write(filmDir, "events.json", { dur, ev: sounds, lines, texts });
  await write(filmDir, "words.json", spoken.words);
  await write(filmDir, "cues.json", spoken.cues);
}

export function anythingRenderer(deps: { root: string; helper: Helper | null; runner: ContainerRunner; workerId?: string; inner?: Drawer; kitVersion?: 1 | 2 }) {
  const inner: Drawer = deps.inner ?? mangoRenderer({ root: deps.root, helper: deps.helper, runner: deps.runner, ...(deps.workerId !== undefined && { workerId: deps.workerId }) });
  return {
    async run(ctx: StageContext, req: MangoRequest): Promise<Drawn> {
      const filmDir = await filmDirOf(deps.root, req.videoId);
      await lay(filmDir, deps.kitVersion ?? 1);
      // the page reads it as it opens: an earlier version's words must not be in it
      await rm(path.join(filmDir, "words.json"), { recursive: true, force: true });
      const events = await inner.run(ctx, { ...req, job: { kind: "events" } });
      await describe(filmDir);
      return req.job.kind === "events" ? events : inner.run(ctx, req);
    },
    async finish(ctx: StageContext, videoId: string, o: { fps: 24 | 30; grain: number }) {
      const filmDir = await filmDirOf(deps.root, videoId);
      await rm(path.join(filmDir, "mix.py"), { force: true });
      await cp(path.join(STARTER, "mix.py"), path.join(filmDir, "mix.py"));
      return inner.finish(ctx, videoId, o);
    },
  };
}
