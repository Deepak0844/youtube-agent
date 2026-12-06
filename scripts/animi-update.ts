// Copies the stop-motion toolkit (its Python tools, guides and the eight material styles) from a local clone of the upstream
// project into engine-kit/animi at one commit, renames its settings and wording, and writes PINNED and MANIFEST.json.
// usage: npm run animi:update -- <path to the clone> <commit>
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const KIT = path.resolve("engine-kit/animi");
const [clone, commit] = process.argv.slice(2);
if (!clone || !commit) throw new Error("usage: npm run animi:update -- <path to the clone> <commit>");

const SKILL = "plugin/skills/lemo-animi";
const STYLES = ["clay", "papercraft", "tin", "felt", "cardboard", "wood", "crochet", "fabric"];
// Left out on purpose: the review web page (the app has its own steps), the shell tools (install, image tool, contact sheet)
// the instrument sample downloader (about 1.4 GB), and each style's example pictures (about 66 MB). The title plate's material close-up is kept: the end cards use it.
const WANTED: Array<[RegExp, string]> = [
  [/^LICENSE$/, "LICENSE"],
  [new RegExp(`^${SKILL}/scripts/(?!review\\.py$)[^/]+\\.py$`), "tools/"],
  [new RegExp(`^${SKILL}/scripts/audio/(?!fetch_instruments\\.py$|instruments\\.json$)[^/]+\\.py$`), "tools/audio/"],
  [new RegExp(`^${SKILL}/references/[^/]+\\.md$`), "references/"],
  [new RegExp(`^${SKILL}/styles/_common/[^/]+$`), "styles/_common/"],
  [new RegExp(`^${SKILL}/styles/(${STYLES.join("|")})/(STYLE\\.md|style\\.json|poster\\.jpg|prompts/[^/]+\\.txt|ref/texture\\.jpg)$`), "styles/"],
];
const git = (...args: string[]) => execFileSync("git", ["-C", clone, ...args], { maxBuffer: 64 * 1024 * 1024 });
const full = git("rev-parse", `${commit}^{commit}`).toString().trim();
const listed = git("ls-tree", "-r", "--name-only", full).toString().split("\n").filter(Boolean);

// The original name stays in the licence text and nowhere else.
const NAME = ["le", "mo"].join("");
const RENAMES: Array<[RegExp, string]> = [
  [new RegExp(`${NAME.toUpperCase()}_ANIMI_`, "g"), "ANIMI_"],
  [new RegExp(`${NAME}-animi`, "gi"), "animi"],
  [new RegExp(`${NAME}lab`, "gi"), "the upstream authors"],
];
const keep = (f: string) => f === "LICENSE" || /\.(jpg|png)$/.test(f);

/** Where a source file goes in the kit, or null when it is not wanted. */
function target(source: string): string | null {
  for (const [re, to] of WANTED) {
    if (!re.test(source)) continue;
    if (!to.endsWith("/")) return to;
    return to === "styles/" ? `styles/${source.slice(`${SKILL}/styles/`.length)}` : `${to}${path.posix.basename(source)}`;
  }
  return null;
}

for (const entry of ["tools", "references", "styles", "LICENSE"]) rmSync(path.join(KIT, entry), { recursive: true, force: true });
const files: string[] = [];
for (const source of listed) {
  const file = target(source);
  if (!file) continue;
  files.push(file);
  let body = git("show", `${full}:${source}`);
  if (!keep(file)) body = Buffer.from(RENAMES.reduce((t, [from, to]) => t.replace(from, to), body.toString("utf8")), "utf8");
  mkdirSync(path.dirname(path.join(KIT, file)), { recursive: true });
  writeFileSync(path.join(KIT, file), body);
}
writeFileSync(path.join(KIT, "PINNED"), `${full}\n`);
const manifest = Object.fromEntries(files.sort().map((f) => [f, createHash("sha256").update(readFileSync(path.join(KIT, f))).digest("hex")]));
writeFileSync(path.join(KIT, "MANIFEST.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`copied ${files.length} files at ${full}`);
