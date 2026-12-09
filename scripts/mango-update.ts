// Copies the drawing and sound toolkit from a local clone of the upstream project into engine-kit/mango at one commit,
// renames its settings and wording, applies our patches (engine-kit/mango/patches) and writes PINNED and MANIFEST.json.
// usage: npm run mango:update -- <path to the clone> <commit>
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";

const KIT = path.resolve("engine-kit/mango");
const [clone, commit] = process.argv.slice(2);
if (!clone || !commit) throw new Error("usage: npm run mango:update -- <path to the clone> <commit>");

const WANTED = ["core/render", "core/audio/sfx.py", "core/audio/sampler.py", "core/audio/pluck.py", "core/audio/INSTRUMENTS.md", "core/audio/instruments/index.json", "core/lib.js", "core/three", "core/post", "core/fonts", "requirements.txt", "requirements-music.txt", "LICENSE", "LICENSES"];
// The directing guides and the styles the app offers, given to the AI exactly as a terminal run reads them. The guides are
// kept under guides/. A style brings its text, its poster and its demo's code (not the demo's voices, music, stills or fonts).
const GUIDES: Record<string, string> = { "DIRECTOR.md": "guides/DIRECTOR.md", "TECHNIQUE.md": "guides/TECHNIQUE.md" };
// A style may add files of its own: whiteboard's demo keeps its engine in a folder, and its films are written in the one
// font the demo carries (with that font's licence and the demo's credits).
const STYLES: Record<string, string[]> = {
  "iso-infographic": [],
  whiteboard: ["demo/engine/*.js", "demo/fonts/EMSTech.json", "demo/fonts/OFL-ArchitectsDaughter.txt", "demo/CREDITS"],
  // Styles whose whole drawing code is the demo's own top-level .js files. Their fonts are fetched by the film (fetch_font), not copied.
  "scifi-toon": [],
  "isometric-picture-book": [],
  "rubber-hose": [],
  risograph: [],
  "crayon-book": [],
  "urban-sketch": [],
  watercolor: [],
  // Flat explainers. Sketchnote draws from the page itself and a glyph table (demo/glyphs.json).
  sketchnote: ["demo/glyphs.json"],
  "stick-explainer": [],
  "flat-space-explainer": [],
  // Batch 1 of the longer list. Some keep their engine or scenes in folders; a demo's own story files (events, lines, content) are left out.
  "cel-anime-80s": [],
  "midcentury-toon": ["demo/engine/*.js"],
  "crayon-world": ["demo/engine/*.js"],
  impasto: ["demo/engine/*.js", "demo/scenes/*.js"],
  "colored-pencil": ["demo/glyphs.json"],
  // Batch 2. Paper-lantern keeps its code in demo/src.
  "paper-lantern": ["demo/src/*.js"],
  "paper-popup": [],
  "shadow-puppet": [],
  "ink-wash": [],
  "papercut-red": [],
  // Batch 3. Chalkboard keeps its code in demo/js.
  "brick-toy": [],
  "tilt-shift": [],
  "pixel-rpg": [],
  "hd-2d": [],
  chalkboard: ["demo/js/*.js"],
};
const styleFiles = (slug: string) => ["STYLE.md", "DEMO.md", "style.json", "poster.jpg", "demo/index.html", "demo/mix.py", "demo/*.js", ...STYLES[slug]!].map((f) => `styles/${slug}/${f}`);
const git = (...args: string[]) => execFileSync("git", ["-C", clone, ...args], { maxBuffer: 32 * 1024 * 1024 });
const full = git("rev-parse", `${commit}^{commit}`).toString().trim();
const listed = (paths: string[]) => git("ls-tree", "-r", "--name-only", full, "--", ...paths).toString().split("\n").filter(Boolean);
const inStyle = (slug: string) => {
  const wanted = styleFiles(slug);
  return listed([`styles/${slug}`]).filter((f) => wanted.some((w) => (w.endsWith("*.js") ? f.startsWith(w.slice(0, -4)) && f.endsWith(".js") && !f.slice(w.length - 4).includes("/") : f === w)));
};
const sources = [...listed(WANTED), ...listed(Object.keys(GUIDES)), ...Object.keys(STYLES).flatMap(inStyle)];

// The original name stays in the licence texts and nowhere else.
const NAME = ["le", "mo"].join("");
const RENAMES: Array<[RegExp, string]> = [
  [new RegExp(`${NAME} \\?${"lab"}`, "gi"), "upstream ?lab"],
  [new RegExp(`${NAME}lab`, "gi"), "the upstream authors"],
  [new RegExp(`sh plugin/skills/${NAME}-opuscar/scripts/setup\\.sh( deps( music| voice)?)?`, "g"), "npm run mango:setup"],
  [new RegExp(`${NAME.toUpperCase()}_`, "g"), "MANGO_"],
  [new RegExp(`${NAME}-opuscar`, "gi"), "mango"],
  // A demo preloads the glyphs of the project name as a quoted word.
  [new RegExp(`'${NAME}'`, "gi"), "'Mango'"],
];
const keep = (f: string) => f === "LICENSE" || f.startsWith("LICENSES/") || /\.(woff2|ttf|jpg)$/.test(f);

for (const entry of ["core", "guides", "styles", "LICENSE", "LICENSES", "requirements.txt", "requirements-music.txt"]) rmSync(path.join(KIT, entry), { recursive: true, force: true });
const files: string[] = [];
for (const source of sources) {
  const file = GUIDES[source] ?? source;
  files.push(file);
  let body = git("show", `${full}:${source}`);
  if (!keep(file)) body = Buffer.from(RENAMES.reduce((t, [from, to]) => t.replace(from, to), body.toString("utf8")), "utf8");
  mkdirSync(path.dirname(path.join(KIT, file)), { recursive: true });
  writeFileSync(path.join(KIT, file), body);
}
const patches = path.join(KIT, "patches");
if (existsSync(patches)) for (const p of readdirSync(patches).filter((f) => f.endsWith(".patch")).sort()) execFileSync("git", ["apply", "--directory=engine-kit/mango", path.join(patches, p)], { stdio: "inherit" });

writeFileSync(path.join(KIT, "PINNED"), `${full}\n`);
const manifest = Object.fromEntries(files.sort().map((f) => [f, createHash("sha256").update(readFileSync(path.join(KIT, f))).digest("hex")]));
writeFileSync(path.join(KIT, "MANIFEST.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`copied ${files.length} files at ${full}`);
