// The cartoon world's model library, on the Mac (real Blender). Nothing here is run by the app.
//   npm run cartoon-world -- build [name]    makes the models again from engine-kit/cartoon-world/build
//   npm run cartoon-world -- sheet <show>    draws a picture sheet (engine-kit/cartoon-world/sheets/<show>.jpg)
//   npm run cartoon-world -- places <place>  draws a place in all its lights (sheets/place-<place>.jpg) and times a frame
//   npm run cartoon-world -- places <place> <light>  the same in one light, for a quick look (.data/cartoon-world/place-<place>.jpg)
//   npm run cartoon-world -- places          puts the wide views drawn last together (sheets/places.jpg)
//   npm run cartoon-world -- clip <show>     draws a short video (.data/cartoon-world/<show>.mp4)
//   npm run cartoon-world -- object <name>   builds shows/obj_<name>.py as a film would (.data/cartoon-world/object-<name>.*)
// The shows are films like any other: drawn by the helper's own jobs, inside the sandbox.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { drawCaptions } from "../helper/blender/captions";
import { LIMITS, runBlenderJob, type BlenderDeps } from "../helper/blender/jobs";
import { BLENDER, RULES, sandboxCommand } from "../helper/blender/sandbox";
import { BATCH_FRAMES, BLENDER_FPS, type BlenderJob } from "../src/server/mango/blender-jobs";
import { modelProblem } from "../src/server/mango/model-file";

const WORLD = path.resolve("engine-kit/cartoon-world");
const OUT = ".data/cartoon-world";
const ID = "00000000-0000-7000-8000-000000000004";

function build(name?: string) {
  const script = path.join(WORLD, "build", "all.py");
  execFileSync(BLENDER, ["-b", "--factory-startup", "--python-exit-code", "1", "-P", script, "--", ...(name ? [name] : [])], { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" })
    .split("\n").filter((l) => l.startsWith("made ")).forEach((l) => console.log(l));
}

async function open(show: string, setting = "") {
  if (!/^[a-z0-9-]+$/.test(show)) throw new Error("name a show from engine-kit/cartoon-world/shows");
  mkdirSync(OUT, { recursive: true });
  const film = path.join(realpathSync(OUT), "videos", ID, "mango");
  rmSync(path.dirname(film), { recursive: true, force: true });
  mkdirSync(film, { recursive: true });
  // "hero" holds the ground the other shows stand on.
  copyFileSync(path.join(WORLD, "shows", "hero.py"), path.join(film, "hero.py"));
  writeFileSync(path.join(film, "film.py"), setting + readFileSync(path.join(WORLD, "shows", `${show}.py`), "utf8"));
  // A show that builds its own object brings the object's file, as a film does.
  const own = path.join(WORLD, "shows", `obj_${show}.py`);
  if (existsSync(own)) copyFileSync(own, path.join(film, `obj_${show}.py`));
  const deps: BlenderDeps = {
    command: (box, script, args) => sandboxCommand({ blender: BLENDER, rules: RULES, box, script, args }),
    kitDir: path.resolve("engine-kit/blender/kit"), worldDir: WORLD, limits: LIMITS,
    captions: (texts, out) => drawCaptions(path.resolve("engine-kit/mango"), texts, out),
  };
  const run = async (job: BlenderJob) => {
    const lines: string[] = [];
    const r = await runBlenderJob(deps, film, job, { signal: new AbortController().signal, onLine: (l) => lines.push(l) });
    for (const l of lines) if (/^(FILM ERROR|SAME|BAD|slide )/.test(l)) console.log(l);
    if (r.code !== 0 || r.timedOut || lines.some((l) => l.startsWith("BAD"))) throw new Error(`${job.kind} failed: ${r.error ?? lines.slice(-8).join("\n")}`);
    return lines;
  };
  await run({ kind: "b_meta" });
  const { dur } = JSON.parse(readFileSync(path.join(film, "events.json"), "utf8")) as { dur: number };
  return { film, run, dur };
}

/** The object job on its own: what comes out of the box, and what the checker says of it. */
async function object(name: string) {
  const { film, run } = await open(name);
  await run({ kind: "b_object", name });
  for (const ext of ["glb", "jpg", "json"]) copyFileSync(path.join(film, "objects3d", `${name}.${ext}`), path.join(OUT, `object-${name}.${ext}`));
  const glb = readFileSync(path.join(OUT, `object-${name}.glb`));
  console.log(`model file ${Math.round(glb.length / 1024)} KB, checker: ${modelProblem(glb) ?? "safe"}`);
  console.log(readFileSync(path.join(OUT, `object-${name}.json`), "utf8"));
  console.log(path.resolve(OUT, `object-${name}.jpg`));
}

/** One still for each second of the show, as one picture. */
async function sheet(show: string) {
  // "library-things" is the show "library" for one group of the catalogue.
  const group = /^library-([a-z]+)$/.exec(show)?.[1];
  const { film, run, dur } = group ? await open("library", `GROUP = "${group}"\n`) : await open(show);
  const times = Array.from({ length: Math.min(24, Math.floor(dur)) }, (_, i) => i + 0.5);
  await run({ kind: "b_same", times: times.filter((_, i) => i % 7 === 2).slice(0, 4) });
  await run({ kind: "b_stills", times });
  tile(times.map((t) => path.join(film, "stills", `t_${t}.jpg`)), group && group !== "people" ? 6 : times.length > 12 ? 8 : 6, show, !!group && group !== "people");
}

/** `middle` keeps only the middle of each tall picture. */
function tile(files: string[], across: number, name: string, middle = false, dir = path.join(WORLD, "sheets"), cells?: [number, number][]) {
  const [w, h] = middle ? [480, 480] : [360, 640];
  const layout = files.map((_, i) => (cells ? `${cells[i]![0] * w}_${cells[i]![1] * h}` : `${(i % across) * w}_${Math.floor(i / across) * h}`)).join("|");
  mkdirSync(dir, { recursive: true });
  const to = path.join(dir, `${name}.jpg`);
  execFileSync("ffmpeg", ["-v", "error", "-y", ...files.flatMap((f) => ["-i", f]), "-filter_complex", `${files.map((_, i) => `[${i}]${middle ? "crop=iw:iw," : ""}scale=${w}:${h}[s${i}]`).join(";")};${files.map((_, i) => `[s${i}]`).join("")}xstack=inputs=${files.length}:layout=${layout}:fill=white`, "-frames:v", "1", "-q:v", "4", to]);
  console.log(to);
}

/** The show draws the light numbered SHOW; its first three seconds are three views. */
async function places(show?: string, only?: string) {
  const { placeLights, places: all } = JSON.parse(readFileSync(path.join(WORLD, "catalog.json"), "utf8")) as { placeLights: Record<string, string[]>; places: string[] };
  if (!show) {
    // one row a place, as many pictures as it has lights
    const rows = all.map((p, r) => placeLights[p]!.map((l, c) => [path.join(OUT, "places", p, `${l}-0.jpg`), c, r] as const)).flat();
    return tile(rows.map(([f]) => f), Math.max(...all.map((p) => placeLights[p]!.length)), "places", false, undefined, rows.map(([, c, r]) => [c, r]));
  }
  const lights = placeLights[show];
  if (!lights) throw new Error(`places: ${all.join(", ")}`);
  if (only && !lights.includes(only)) throw new Error(`lights: ${lights.join(", ")}`);
  const keep = path.join(OUT, "places", show);
  mkdirSync(keep, { recursive: true });
  const views = [0.5, 1.5, 2.5];
  const files: string[][] = views.map(() => []);
  for (const [i, light] of lights.entries()) {
    if (only && light !== only) continue;
    const { film, run } = await open(show, `SHOW = ${i}\n`);
    await run({ kind: "b_same", times: views });
    await run({ kind: "b_stills", times: views });
    for (const [k, t] of views.entries()) {
      const to = path.join(keep, `${light}-${k}.jpg`);
      copyFileSync(path.join(film, "stills", `t_${t}.jpg`), to);
      files[k]!.push(to);
    }
    const took = (await run({ kind: "b_frames", from: 1, to: 8, total: 72 })).flatMap((l) => /^@@ frame \d+ ([\d.]+)s$/.exec(l)?.[1] ?? []).map(Number).slice(1);
    console.log(`${light}: ${(took.reduce((a, b) => a + b, 0) / took.length).toFixed(2)} s a frame (wide view)`);
  }
  if (only) tile(files.flat(), views.length, `place-${show}`, false, OUT);
  else tile(files.flat(), lights.length, `place-${show}`);
}

async function clip(show: string) {
  const { film, run, dur } = await open(show);
  await run({ kind: "b_same", times: [0.25, 0.5, 0.8].map((p) => Math.round(dur * p * 100) / 100) });
  const total = Math.round(dur * BLENDER_FPS);
  const began = Date.now();
  for (let from = 1; from <= total; from += BATCH_FRAMES) await run({ kind: "b_frames", from, to: Math.min(from + BATCH_FRAMES - 1, total), total });
  console.log(`${((Date.now() - began) / 1000 / total).toFixed(2)} s a frame`);
  await run({ kind: "b_encode", total });
  copyFileSync(path.join(film, "video.mp4"), path.join(OUT, `${show}.mp4`));
  console.log(path.resolve(OUT, `${show}.mp4`));
}

const [what, name, light] = process.argv.slice(2);
const go = async () => {
  if (what === "build") return build(name);
  if (what === "sheet" && name) return sheet(name);
  if (what === "places") return places(name, light);
  if (what === "clip" && name) return clip(name);
  if (what === "object" && name) return object(name);
  throw new Error("npm run cartoon-world -- build [name] | sheet <show> | places [place] [light] | clip <show> | object <name>");
};
go().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
