import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { openRegular } from "@/server/storage/regular-file";

// What a free-form 3D film downloaded: each file under film/assets/ should be listed in film/assets.json with where it came
// from and its licence, checked against the sites the box really visited. A problem never fails the film: the owner is told
// before publishing. assets.json is the AI's, so it is read small, checked, and printed as plain text.

const ALLOWED = new Set(["CC0", "CC-BY"]);
const MAX_FILE = 256 * 1024;
const field = z.string().max(500);
const listSchema = z.array(z.object({ file: field, url: field, license: field, author: field })).max(100);

const plain = (s: string) => s.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, 200);
const hostOf = (url: string): string => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.hostname : "";
  } catch {
    return "";
  }
};

async function readSmall(file: string): Promise<unknown> {
  const fh = await openRegular(file).catch(() => null);
  if (!fh) return null;
  try {
    return (await fh.stat()).size > MAX_FILE ? null : (JSON.parse(await fh.readFile("utf8")) as unknown);
  } catch {
    return null;
  } finally {
    await fh.close();
  }
}

async function filesUnder(dir: string, rel: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => [])) {
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) out.push(...(await filesUnder(dir, r)));
    else out.push(r);
  }
  return out.sort();
}

export async function checkAssets(filmDir: string, hosts: readonly string[]): Promise<{ credits: string[]; warnings: string[] }> {
  const files = await filesUnder(filmDir, "assets");
  const parsed = listSchema.safeParse(await readSmall(path.join(filmDir, "assets.json")));
  const listed = new Map((parsed.success ? parsed.data : []).map((e) => [e.file, e]));
  const credits: string[] = [];
  const warnings: string[] = [];
  for (const file of files) {
    const e = listed.get(file);
    const name = plain(file);
    if (!e) {
      warnings.push(`${name}: no source given. Check it before publishing.`);
      continue;
    }
    const host = hostOf(e.url);
    if (!ALLOWED.has(e.license)) warnings.push(`${name}: licence "${plain(e.license)}" is not CC0 or CC-BY. Check it before publishing.`);
    if (!hosts.includes(host)) warnings.push(`${name}: it was not downloaded from ${plain(host) || "the address given"}. Check its source before publishing.`);
    credits.push(`${name} by ${plain(e.author)} (${plain(e.license)}) ${plain(e.url)}`);
  }
  return { credits, warnings };
}

/** The sites a film's boxes have visited, over all its runs: kept beside the film folder, where the AI cannot write. */
export async function rememberHosts(filmDir: string, seen: readonly string[]): Promise<string[]> {
  const file = path.join(path.dirname(filmDir), "box-hosts.json");
  const before = z.array(z.string()).safeParse(await readSmall(file));
  const all = [...new Set([...(before.success ? before.data : []), ...seen])].slice(0, 2000).sort();
  if (seen.length) await writeFile(file, JSON.stringify(all));
  return all;
}
