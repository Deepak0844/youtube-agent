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
const git = (...args: string[]) => execFileSync("git", ["-C", clone, ...args], { maxBuffer: 32 * 1024 * 1024 });
const full = git("rev-parse", `${commit}^{commit}`).toString().trim();
const files = git("ls-tree", "-r", "--name-only", full, "--", ...WANTED).toString().split("\n").filter(Boolean);

// The original name stays in the licence texts and nowhere else.
const NAME = ["le", "mo"].join("");
const RENAMES: Array<[RegExp, string]> = [
  [new RegExp(`sh plugin/skills/${NAME}-opuscar/scripts/setup\\.sh( deps( music| voice)?)?`, "g"), "npm run mango:setup"],
  [new RegExp(`${NAME.toUpperCase()}_`, "g"), "MANGO_"],
  [new RegExp(`${NAME}-opuscar`, "gi"), "mango"],
];
const keep = (f: string) => f === "LICENSE" || f.startsWith("LICENSES/") || /\.(woff2|ttf)$/.test(f);

for (const entry of ["core", "LICENSE", "LICENSES", "requirements.txt", "requirements-music.txt"]) rmSync(path.join(KIT, entry), { recursive: true, force: true });
for (const file of files) {
  let body = git("show", `${full}:${file}`);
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
