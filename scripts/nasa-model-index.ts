// Makes src/server/models/nasa-index.json: the GLB models in NASA's public-domain 3D Resources repository, with names and
// sizes, so a film can find one without searching GitHub. Run once by hand (npx tsx scripts/nasa-model-index.ts) and commit
// the JSON; the app itself never calls GitHub's API.
import { writeFileSync } from "node:fs";
import path from "node:path";

const TREE = "https://api.github.com/repos/nasa/NASA-3D-Resources/git/trees/master?recursive=1";
async function main(): Promise<void> {
  const res = await fetch(TREE, { headers: { accept: "application/vnd.github+json" } });
  if (!res.ok) throw new Error(`GitHub said ${res.status}`);
  const data = (await res.json()) as { truncated: boolean; tree: Array<{ path: string; type: string; size?: number }> };
  if (data.truncated) throw new Error("GitHub cut the file list short; the index would be incomplete");
  const seen = new Set<string>();
  const models = data.tree
    .filter((t) => t.type === "blob" && t.path.toLowerCase().endsWith(".glb"))
    .map((t) => {
      const name = path.basename(t.path, path.extname(t.path)).trim();
      let id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
      for (let n = 2; seen.has(id); n++) id = `${id.replace(/-\d+$/, "")}-${n}`;
      seen.add(id);
      return { id, name, path: t.path, bytes: t.size ?? null };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  writeFileSync(path.resolve("src/server/models/nasa-index.json"), JSON.stringify(models, null, 1) + "\n");
  console.log(`${models.length} models`);
}

void main();
