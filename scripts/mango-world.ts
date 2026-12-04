// Our own tool for the browser kit of the cartoon world (engine-kit/mango-world). Not part of the app.
//
//   npx tsx scripts/mango-world.ts export street          Blender writes the place for the browser
//   npx tsx scripts/mango-world.ts check [light] [blur]   one picture of people and autos, to look at
//   npx tsx scripts/mango-world.ts look [--stills] [--browser] [--lights sunny,night]
//                                                         the same shot in both looks, side by side, with times
//   npx tsx scripts/mango-world.ts pair <name> <film.py> <film.js> <t...> [--browser|--small] | clip <name> <film.py> <film.js> <from> <seconds>
//                                                         moments of any film in both looks, side by side;
//                                                         word captions are taken from <film>.words.json
//   npx tsx scripts/mango-world.ts clip <name> <film.py> <film.js> <from> <seconds>
//                                                         that stretch of the film in both looks, side by side, with times
//
// Blender and the drawing wait until no other Blender is running.
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { drawCaptions } from "../helper/blender/captions";
import type { CaptionPicture } from "../src/server/mango/blender-jobs";

const BLENDER = "/Applications/Blender.app/Contents/MacOS/Blender";
const WORLD = path.resolve("engine-kit/mango-world");
const LIBRARY = path.resolve("engine-kit/cartoon-world");
const OUT = path.join(homedir(), "Personal/video-skill-blender/look-preview/mango-look");
const LIGHTS = ["sunny", "rain", "evening", "night"];
const SIZE = { w: 1080, h: 1920 };

const busy = (): boolean => {
  try {
    execFileSync("pgrep", ["-f", "Blender -b"], { stdio: "ignore" });
    return true;
  } catch {
    return false; // pgrep finds none
  }
};

/** Waits until no other Blender runs, seen twice: a film starts one Blender after another. */
async function free(): Promise<void> {
  for (;;) {
    if (!busy()) {
      await wait(20_000);
      if (!busy()) return;
    }
    console.log("another Blender is running: waiting");
    await wait(60_000);
  }
}

/** Runs one of our own scripts in Blender; returns what it printed. */
async function blender(script: string, args: string[], cwd: string): Promise<string> {
  await free();
  return new Promise((resolve, reject) => {
    const child = spawn(BLENDER, ["-b", "--factory-startup", "--python-exit-code", "1", "-P", script, "--", ...args], { cwd });
    let out = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (d: Buffer) => (out += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`Blender failed (${code}):\n${out.slice(-2000)}`))));
  });
}

const wordsOf = (film: string) => film.replace(/\.(js|py)$/, ".words.json");

/** What the app does for a film before Blender draws it: pictures of its texts and word captions. */
async function blenderCaptions(box: string, py: string): Promise<void> {
  await mkdir(path.join(box, "out"), { recursive: true });
  await blender(path.join(box, "run.py"), ["meta"], box);
  const { texts } = JSON.parse(await readFile(path.join(box, "out", "meta.json"), "utf8")) as { texts: CaptionPicture[] };
  const words = existsSync(wordsOf(py)) ? (JSON.parse(await readFile(wordsOf(py), "utf8")) as { id: string; text: string }[]) : [];
  if (words.length) await cp(wordsOf(py), path.join(box, "words3d.json"));
  if (texts.length + words.length) await drawCaptions(path.resolve("engine-kit/mango"), [...texts, ...words.map((w) => ({ ...w, style: "word" as const }))], path.join(box, "captions3d"));
}

/** The folder a page is drawn from: the film server serves only this one, and follows no links out of it. */
async function filmFolder(page: "film" | "check", film = path.join(WORLD, "look", "film.js")): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "mango-world-"));
  // the layout a film of the app has: the page and film.js, and the kit with its library under world3d/
  const world = path.join(dir, "world3d");
  await cp(page === "film" ? path.join(WORLD, "film.html") : path.join(WORLD, "look", "check.html"), path.join(dir, "index.html"));
  await cp(path.join(WORLD, "kit"), path.join(world, "kit"), { recursive: true });
  await cp(path.join(WORLD, "places"), path.join(world, "places"), { recursive: true });
  await cp(path.join(LIBRARY, "models"), path.join(world, "models"), { recursive: true });
  await cp(path.join(LIBRARY, "catalog.json"), path.join(world, "catalog.json"));
  await cp(film, path.join(dir, "film.js"));
  await cp(path.join(WORLD, "look", "shot.json"), path.join(dir, "shot.json"));
  const words = wordsOf(film);
  if (existsSync(words)) await cp(words, path.join(dir, "words3d.json"));
  return dir;
}

type Page = { evaluate<T>(fn: (a: number) => T, a: number): Promise<T>; screenshot(o: { type: "png" }): Promise<Buffer> };
async function open(dir: string, q: string): Promise<{ page: Page; browser: { close(): Promise<void> } }> {
  const lib = (await import(pathToFileURL(path.resolve("engine-kit/mango/core/render/page.mjs")).href)) as {
    openDemo(dir: string, o: { w: number; h: number; q: string }): Promise<{ page: Page; browser: { close(): Promise<void> } }>;
  };
  return lib.openDemo(dir, { ...SIZE, q });
}
const closeServer = async () => ((await import(pathToFileURL(path.resolve("engine-kit/mango/core/render/page.mjs")).href)) as { closeServer(): void }).closeServer();

const draw = async (page: Page, t: number): Promise<Buffer> => {
  await page.evaluate((at) => (globalThis as unknown as { render(t: number): void }).render(at), t);
  return page.screenshot({ type: "png" });
};

const ffmpeg = (args: string[]) => execFileSync("ffmpeg", ["-y", "-v", "error", ...args], { stdio: "inherit" });
const frameName = (n: number) => `f_${String(n).padStart(4, "0")}.png`;

async function exportPlace(name: string): Promise<void> {
  console.log(await blender(path.join(WORLD, "export", "place.py"), ["place", name, path.join(WORLD, "places")], WORLD).then((o) => o.split("\n").filter((l) => /RESULT|Error|Warning/.test(l)).join("\n")));
}

async function check(light: string, blur: string): Promise<void> {
  const dir = await filmFolder("check");
  await free();
  const { page, browser } = await open(dir, `light=${light}&blur=${blur}`);
  await mkdir(OUT, { recursive: true });
  const file = path.join(OUT, `check-${light}-${blur}.png`);
  await writeFile(file, await draw(page, 0));
  console.log(file);
  await browser.close();
  await closeServer();
  await rm(dir, { recursive: true, force: true });
}

/** A folder in which run.py draws film.py with the Blender kit and the library. */
async function blenderBox(film: string): Promise<string> {
  const box = await mkdtemp(path.join(tmpdir(), "mango-blender-"));
  await cp(path.resolve("engine-kit/blender/kit"), box, { recursive: true });
  await mkdir(path.join(box, "world"));
  await cp(path.join(LIBRARY, "models"), path.join(box, "world", "models"), { recursive: true });
  await cp(path.join(LIBRARY, "catalog.json"), path.join(box, "world", "catalog.json"));
  await cp(film, path.join(box, "film.py"));
  return box;
}

async function pair(args: string[]): Promise<void> {
  const browserOnly = args.includes("--browser");
  const small = args.includes("--small"); // 720x1280, browser only
  if (small) Object.assign(SIZE, { w: 720, h: 1280 });
  const [name, py, js, ...times] = args.filter((a) => a !== "--browser" && a !== "--small");
  if (!name || !py || !js || !times.length) throw new Error("pair <name> <film.py> <film.js> <t...>");
  const out = path.join(OUT, name);
  await mkdir(out, { recursive: true });
  const dir = await filmFolder("film", path.resolve(js));
  await free();
  const { page, browser } = await open(dir, "");
  const started = Date.now();
  for (const t of times) await writeFile(path.join(out, `mango_${t}.png`), await draw(page, Number(t)));
  console.log(`Mango: ${((Date.now() - started) / 1000 / times.length).toFixed(2)} s a still`);
  await browser.close();
  await closeServer();
  await rm(dir, { recursive: true, force: true });
  if (browserOnly || small) return;
  const box = await blenderBox(path.resolve(py));
  await blenderCaptions(box, path.resolve(py));
  const printed = await blender(path.join(box, "run.py"), ["stills", ...times], box);
  console.log(printed.split("\n").filter((l) => /FILM ERROR|Error|Warning|@@/.test(l)).join("\n"));
  for (const t of times) ffmpeg(["-i", path.join(box, "out", "stills", `t_${t}.png`), "-i", path.join(out, `mango_${t}.png`), "-filter_complex", "hstack", path.join(out, `${t}.png`)]);
  await rm(box, { recursive: true, force: true });
  console.log(out);
}

async function clip(args: string[]): Promise<void> {
  const [name, py, js, from, seconds] = args;
  if (!name || !py || !js || !from || !seconds) throw new Error("clip <name> <film.py> <film.js> <from> <seconds>");
  const first = Math.round(Number(from) * 24) + 1;
  const last = first + Math.round(Number(seconds) * 24) - 1;
  const out = path.join(OUT, name);
  const ours = path.join(out, "frames");
  await rm(ours, { recursive: true, force: true });
  await mkdir(ours, { recursive: true });

  const box = await blenderBox(path.resolve(py));
  await blenderCaptions(box, path.resolve(py));
  const started = Date.now();
  const printed = await blender(path.join(box, "run.py"), ["frames", String(first), String(last)], box);
  const theirWhole = (Date.now() - started) / 1000;
  const each = [...printed.matchAll(/@@ frame \d+ ([\d.]+)s/g)].map((m) => Number(m[1]));

  const dir = await filmFolder("film", path.resolve(js));
  await free();
  const opened = Date.now();
  const { page, browser } = await open(dir, "");
  const setup = (Date.now() - opened) / 1000;
  const drawing = Date.now();
  for (let n = first; n <= last; n++) await writeFile(path.join(ours, frameName(n)), await draw(page, (n - 1) / 24));
  const ourEach = (Date.now() - drawing) / 1000 / (last - first + 1);
  // the same moment after other frames must be the same picture
  const t = (first - 1 + 12) / 24;
  await draw(page, 0);
  const afterStart = await draw(page, t);
  await draw(page, (last - 1) / 24);
  const same = afterStart.equals(await draw(page, t));
  await browser.close();
  await closeServer();

  const input = (frames: string) => ["-framerate", "24", "-start_number", String(first), "-i", path.join(frames, "f_%04d.png")];
  ffmpeg([...input(path.join(box, "out", "frames")), ...input(ours), "-filter_complex", "hstack", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", path.join(out, "clip.mp4")]);
  const times = [
    `Blender: ${(each.reduce((a, b) => a + b, 0) / each.length).toFixed(2)} s a frame (${each.length} frames, whole run ${theirWhole.toFixed(0)} s)`,
    `Mango: ${ourEach.toFixed(2)} s a frame (opening the page ${setup.toFixed(1)} s)`,
    `Mango same picture in any order: ${same ? "yes" : "NO"}`,
  ].join("\n");
  await writeFile(path.join(out, "times.txt"), times + "\n");
  console.log(`${times}\n${path.join(out, "clip.mp4")}`);
  await Promise.all([box, dir].map((d) => rm(d, { recursive: true, force: true })));
}

async function look(args: string[]): Promise<void> {
  const stillsOnly = args.includes("--stills");
  const browserOnly = args.includes("--browser");
  const at = args.indexOf("--lights");
  const lights = at >= 0 ? args[at + 1]!.split(",") : LIGHTS;
  await mkdir(OUT, { recursive: true });
  const shot = JSON.parse(await readFile(path.join(WORLD, "look", "shot.json"), "utf8")) as { dur: number; stills: number[]; camera: unknown };
  const frames = shot.dur * 24;
  // both sides from the same code: the street is written out again
  await exportPlace("street");
  const film = await filmFolder("film");

  const times: string[] = [];
  for (const light of lights) {
    const theirs = path.join(OUT, "blender", light);
    if (!browserOnly) {
      const box = await mkdtemp(path.join(tmpdir(), "mango-blender-"));
      await cp(path.resolve("engine-kit/blender/kit"), box, { recursive: true });
      await mkdir(path.join(box, "world"));
      await cp(path.join(LIBRARY, "models"), path.join(box, "world", "models"), { recursive: true });
      await cp(path.join(LIBRARY, "catalog.json"), path.join(box, "world", "catalog.json"));
      await cp(path.join(WORLD, "look", "film.py"), path.join(box, "film.py"));
      await writeFile(path.join(box, "shot.json"), JSON.stringify({ ...shot, light }));
      await rm(theirs, { recursive: true, force: true });
      await mkdir(theirs, { recursive: true });
      const started = Date.now();
      await blender(path.join(box, "run.py"), ["stills", ...shot.stills.map(String)], box);
      for (const t of shot.stills) await cp(path.join(box, "out", "stills", `t_${t}.png`), path.join(theirs, `t_${t}.png`));
      if (!stillsOnly) {
        const printed = await blender(path.join(box, "run.py"), ["frames", "1", String(frames)], box);
        const each = [...printed.matchAll(/@@ frame \d+ ([\d.]+)s/g)].map((m) => Number(m[1]));
        const total = each.reduce((a, b) => a + b, 0);
        times.push(`${light} Blender: ${(total / each.length).toFixed(2)} s a frame (whole run ${((Date.now() - started) / 1000).toFixed(0)} s, start-up included)`);
        await cp(path.join(box, "out", "frames"), path.join(theirs, "frames"), { recursive: true });
      }
      await rm(box, { recursive: true, force: true });
    }

    const ours = path.join(OUT, "mango", light);
    await rm(ours, { recursive: true, force: true });
    await mkdir(path.join(ours, "frames"), { recursive: true });
    await free(); // before the clock: the wait is not part of opening the page
    const opened = Date.now();
    const { page, browser } = await open(film, `light=${light}`);
    const setup = (Date.now() - opened) / 1000;
    for (const t of shot.stills) await writeFile(path.join(ours, `t_${t}.png`), await draw(page, t));
    if (!stillsOnly) {
      const started = Date.now();
      for (let n = 1; n <= frames; n++) await writeFile(path.join(ours, "frames", frameName(n)), await draw(page, (n - 1) / 24));
      times.push(`${light} Mango: ${((Date.now() - started) / 1000 / frames).toFixed(2)} s a frame (opening the page ${setup.toFixed(1)} s)`);
      // the same moment after other frames, and on a fresh page, must be the same picture
      const t = 60 / 24;
      await draw(page, 0);
      const afterStart = await draw(page, t);
      await draw(page, (frames - 1) / 24);
      const afterEnd = await draw(page, t);
      await free();
      const fresh = await open(film, `light=${light}`);
      const first = await draw(fresh.page, t);
      await fresh.browser.close();
      times.push(`${light} same picture in any order: ${afterStart.equals(afterEnd) && afterStart.equals(first) ? "yes" : "NO"}`);
    }
    await browser.close();

    if (!browserOnly) {
      // Blender on the left, Mango on the right
      for (const t of shot.stills) ffmpeg(["-i", path.join(theirs, `t_${t}.png`), "-i", path.join(ours, `t_${t}.png`), "-filter_complex", "hstack", path.join(OUT, `${light}-${t}.png`)]);
      if (!stillsOnly) {
        const input = (dir: string) => ["-framerate", "24", "-i", path.join(dir, "frames", "f_%04d.png")];
        ffmpeg([...input(theirs), ...input(ours), "-filter_complex", "hstack", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", path.join(OUT, `${light}.mp4`)]);
      }
    }
    console.log(times.slice(-3).join("\n"));
  }
  if (times.length) await writeFile(path.join(OUT, "times.txt"), times.join("\n") + "\n");
  await closeServer();
  await rm(film, { recursive: true, force: true });
  console.log((await readdir(OUT)).join("  "));
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "export" && rest[0]) await exportPlace(rest[0]);
  else if (command === "check") await check(rest[0] ?? "sunny", rest[1] ?? "0");
  else if (command === "look") await look(rest);
  else if (command === "pair") await pair(rest);
  else if (command === "clip") await clip(rest);
  else {
    console.error("usage: mango-world.ts export <place> | check [light] [blur] | look [--stills] [--browser] [--lights a,b] | pair <name> <film.py> <film.js> <t...>");
    process.exitCode = 2;
  }
}

void main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
