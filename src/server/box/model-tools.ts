import { mkdtemp, mkdir, open, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ToolMessage, type McpContent, type McpTool } from "@/server/engine/mcp/protocol";
import { modelsUsed, rememberModel } from "@/server/mango/credits";
import { MAX_ASSETS_BYTES } from "@/server/mango/sync";
import type { modelCache, KeptModel } from "@/server/models/cache";
import { glbFacts, type GlbFacts } from "@/server/models/glb";
import { downloadFiles, getDownload, MAX_MODEL_BYTES, searchModels, type ModelCandidate, type SourceDeps } from "@/server/models/sources";
import { boxDir } from "./box";
import type { Box } from "./plan";
import { copy, frozenBox, plain, queuedFor, sizeOfFolder } from "./tools";

// SECURITY CONTROL: real 3D models enter a film only here. The app finds and downloads them (licence checked from the source's
// own data, fixed hosts, no key in the box), the box slims them, and the app reads back only the slimmed file's JSON part.

const MAX_MODELS = 6;
const TARGET_TRIANGLES = 300_000;
const MAX_PREVIEW = 1.5 * 1024 * 1024;
const MAX_PREVIEWS = 4; // each picture costs the AI tokens on every find_model call
const MODEL_ID = /^(sketchfab|nasa|polyhaven):([\w-]{1,80})$/;
const say = (text: string): McpContent[] => [{ type: "text", text }];
const arg = (args: unknown, key: string): string => { const v = (args as Record<string, unknown> | null)?.[key]; return typeof v === "string" ? v.trim() : ""; };
const schema = (key: string, description: string) => ({ type: "object", properties: { [key]: { type: "string", description } }, required: [key], additionalProperties: false });
const quote = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
const short = (e: unknown) => (e instanceof Error ? e.message : "unknown error").slice(0, 300);

/** Writes a download into `to` (a new file), at most `room` bytes. */
async function save(res: Response, to: string, room: number): Promise<number> {
  if (!res.ok || !res.body) { await res.body?.cancel().catch(() => undefined); throw new ToolMessage(`A model download failed (${res.status}).`); }
  await mkdir(path.dirname(to), { recursive: true });
  const fh = await open(to, "wx");
  let n = 0;
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      n += chunk.byteLength;
      if (n > room) throw new ToolMessage(`This model is bigger than ${MAX_MODEL_BYTES / 1024 / 1024} MB. Try another.`);
      await fh.write(chunk);
    }
  } finally {
    await fh.close();
  }
  return n;
}

/** A preview picture from a fixed host (JPEG or PNG, at most 1.5 MB), or nothing. */
export async function fetchPreview(url: string | null, sources: SourceDeps): Promise<{ data: Buffer; type: "image/jpeg" | "image/png" } | null> {
  if (!url) return null;
  try {
    const res = await getDownload(url, sources, 15_000);
    const type = res.headers.get("content-type")?.split(";")[0];
    if (!res.ok || (type !== "image/jpeg" && type !== "image/png")) { await res.body?.cancel().catch(() => undefined); return null; }
    const data = Buffer.from(await res.arrayBuffer());
    return data.length > MAX_PREVIEW ? null : { data, type };
  } catch {
    return null;
  }
}

async function preview(url: string | null, sources: SourceDeps): Promise<McpContent | null> {
  const p = await fetchPreview(url, sources);
  return p ? { type: "image", data: p.data.toString("base64"), mimeType: p.type } : null;
}

/** Names and authors come from the sources' own pages: no control characters, cut short. */
export const cleanText = (v: unknown, n: number): string => String(v ?? "").replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/ +/g, " ").trim().slice(0, n);

/** What slimming needs: the film's box and the model sources. */
export interface SlimDeps { box: Box; videoId: string; root: string; signal: AbortSignal; sources: SourceDeps; /** Start the box anew first: the film AI may have left programs running in it. */ fresh?: boolean }

/** Download into the box, slim there, and take back one checked GLB into a temp folder of the app's. */
export async function slimInBox(d: SlimDeps, c: ModelCandidate, safe: string): Promise<{ file: string; facts: GlbFacts; dir: string }> {
  const inBox = boxDir(d.root, d.videoId);
  const frozen = frozenBox(d.box, d.videoId);
  const files = await downloadFiles(c, d.sources).catch((e: unknown) => { throw new ToolMessage(short(e)); });
  // SECURITY CONTROL: what comes out of this box is stored for every later film with the source's licence label. A program the film
  // AI left running could rewrite it, so slimming starts from a box with nothing running. Files stay; the shell reads no profile
  // (box.ts) and python runs isolated (-I), so nothing the AI wrote in the box's home runs here.
  if (d.fresh) await d.box.start(d.videoId, d.signal).catch((e: unknown) => { throw new ToolMessage(short(e)); });
  const work = `.models/${safe}`;
  await frozen(async () => {
    await mkdir(path.join(inBox, ".models"), { recursive: true });
    const dir = await plain(inBox, work);
    await rm(dir, { recursive: true, force: true });
    let total = 0;
    for (const f of files) total += await save(await getDownload(f.url, d.sources, undefined, d.signal), await plain(inBox, `${work}/${f.name}`), MAX_MODEL_BYTES - total);
  });
  const ratioFor = (tris: number | null) => (tris && tris > TARGET_TRIANGLES ? Math.max(TARGET_TRIANGLES / tris, 0.001).toFixed(3) : null);
  const commandFor = (ratio: string | null) => [
    `cd /box/${work}`,
    `IN=${quote(files[0]!.name)}`,
    // A Sketchfab glTF comes zipped: unpack it (Python refuses names that climb out) and slim the first model inside.
    `if [ "$IN" = model.zip ]; then python3 -I -c "import zipfile; zipfile.ZipFile('model.zip').extractall('src')" && IN=$(find src -type f \\( -name '*.glb' -o -name '*.gltf' \\) | head -n 1); fi`,
    `test -n "$IN"`,
    `slim() { gltf-transform optimize "$IN" out.glb --compress false --texture-compress false --texture-size 2048 --flatten false --join false ${ratio ? `--simplify-ratio ${ratio} --simplify-error 0.01` : "--simplify false"}; }`,
    "{ slim || { sleep 5; slim; }; }", // one more try for a passing fault (the tool itself is in the box image)
    // three.js no longer reads the old spec-gloss materials (the model draws white): turn them into metal-rough ones.
    "gltf-transform metalrough out.glb out.glb",
  ].join(" && ");
  const dir = await mkdtemp(path.join(tmpdir(), "model-"));
  try {
    const file = path.join(dir, "model.glb");
    const slimOnce = async (ratio: string | null): Promise<GlbFacts> => {
      const r = await d.box.run(d.videoId, commandFor(ratio), d.signal).catch(() => null);
      if (!r || r.killed || r.timedOut || r.code !== 0) {
        const why = !r ? "the box could not run" : r.killed ? "the box was removed" : r.timedOut ? "it took too long" : `exit code ${r.code}`;
        throw new ToolMessage(`The model could not be slimmed in the box (${why}). Try another model, or build it in code.\n${(r?.output ?? "").slice(-1500)}`);
      }
      await frozen(async () => copy(await plain(inBox, `${work}/out.glb`), file, "the slimmed model"));
      try { return glbFacts(await readFile(file)); } catch (e) { throw new ToolMessage(`The slimmed model is not a usable GLB: ${short(e)}`); }
    };
    const first = ratioFor(c.triangles);
    let facts = await slimOnce(first);
    // The source's triangle count can be missing (NASA) or wrong: slim once more, from the real count.
    if (facts.triangles > TARGET_TRIANGLES * 1.5) facts = await slimOnce(ratioFor(facts.triangles / Number(first ?? 1)));
    if (facts.outside.length) throw new ToolMessage(`The slimmed model still needs outside files (${facts.outside.slice(0, 3).join(", ")}), so it cannot be used. Try another model.`);
    if (facts.decoders.length) throw new ToolMessage(`The slimmed model needs a decoder (${facts.decoders.join(", ")}), so it cannot be used. Try another model.`);
    return { file, facts, dir };
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
}

export function modelTools(d: { box: Box; videoId: string; root: string; workDir: string; filmDir: string; signal: AbortSignal; sources: SourceDeps; cache: ReturnType<typeof modelCache>; log(line: string): void }): McpTool[] {
  const film = path.join(d.workDir, "film");
  const queued = queuedFor(d.videoId);
  const offered = new Map<string, ModelCandidate>(); // what find_model showed in this run

  return [
    {
      name: "find_model",
      description: "Find a free, detailed 3D model of a real thing (a truck, a rover, a chair). Kept models come first, then NASA, Poly Haven and Sketchfab. Only CC0, CC BY and public domain models are shown. Then call get_model with an id.",
      inputSchema: schema("what", "what the model shows, in a few plain words"),
      run: async (a) => {
        const what = arg(a, "what");
        if (!what || what.length > 120) throw new ToolMessage("what must be 1 to 120 characters.");
        const kept = await d.cache.search(what).catch(() => []);
        const { found, notes } = await searchModels(what, d.sources).catch((e: unknown) => ({ found: [] as ModelCandidate[], notes: [`The search failed: ${short(e)}`] }));
        const all = [...kept, ...found.filter((f) => !kept.some((k) => k.id === `kept:${f.id}`))].slice(0, 8);
        for (const c of all) offered.set(c.id, c);
        const lines = all.map((c) => `${c.id} | ${cleanText(c.name, 100)} | ${c.source} | ${c.licence} by ${cleanText(c.author, 80)} | ${c.triangles ?? "?"} triangles`);
        const out: McpContent[] = say([all.length ? lines.join("\n") : "No usable model found. Build it in code with parts.js.", ...notes].join("\n"));
        for (const c of all.slice(0, MAX_PREVIEWS)) { const p = await preview(c.preview, d.sources); if (p) out.push({ type: "text", text: `preview of ${c.id}:` }, p); }
        return out;
      },
    },
    {
      name: "get_model",
      description: `Put a model find_model gave into film/assets/models/ as one slimmed GLB (about ${TARGET_TRIANGLES / 1000}k triangles, 2048 px textures). At most ${MAX_MODELS} models a film. Load it with GLTFLoader, then look at it from the front, side and back with still before using it.`,
      inputSchema: schema("id", "an id from find_model"),
      run: queued(async (a) => {
        const id = arg(a, "id");
        const base = id.startsWith("kept:") ? id.slice(5) : id;
        const m = MODEL_ID.exec(base);
        if (!m) throw new ToolMessage("Use an id that find_model gave.");
        const safe = `${m[1]}-${m[2]}`, rel = `assets/models/${safe}.glb`;
        const used = await modelsUsed(d.filmDir);
        if (!used.some((u) => u.id === base) && used.length >= MAX_MODELS) throw new ToolMessage(`This film already uses ${MAX_MODELS} models, the most allowed. Reuse one of them, or build the rest in code.`);
        let kept = await d.cache.get(base).catch(() => null);
        const cand = offered.get(id) ?? offered.get(base) ?? (kept ? { ...kept.meta, preview: null } : undefined);
        // A model kept by an older slim that the page cannot use (outside files, a decoder, old materials) is slimmed again.
        if (kept) {
          const old = await readFile(kept.file).then(glbFacts).catch(() => null);
          if (!old || old.outside.length || old.decoders.length) kept = null;
        }
        if (!kept) {
          if (!cand || cand.source === "kept") throw new ToolMessage("Call find_model first, then use one of the ids it gives.");
          const s = await slimInBox({ ...d, fresh: true }, cand, safe);
          try {
            const meta: KeptModel = { id: base, source: cand.source, name: cand.name, licence: cand.licence, author: cand.author, url: cand.url, triangles: s.facts.triangles, bytes: (await stat(s.file)).size, keptAt: new Date().toISOString() };
            kept = { file: await d.cache.put(base, s.file, meta), meta };
          } finally {
            await rm(s.dir, { recursive: true, force: true });
          }
        }
        let facts: GlbFacts;
        try { facts = glbFacts(await readFile(kept.file)); } catch (e) { throw new ToolMessage(`The kept model is not a usable GLB: ${short(e)}`); }
        // Into the film by temp file and rename: a stop part way leaves no half model behind.
        const bytes = (await stat(kept.file)).size;
        if ((await sizeOfFolder(path.join(film, "assets"))) + bytes > MAX_ASSETS_BYTES) throw new ToolMessage(`This model would take the film's assets past ${MAX_ASSETS_BYTES / 1024 / 1024} MB. Remove some first.`);
        const dest = await plain(film, rel);
        // A worker stopped mid-copy leaves a .tmp file, which would stop the whole film from syncing: clear old ones.
        for (const f of await readdir(path.dirname(dest)).catch(() => [] as string[])) if (f.endsWith(".tmp")) await rm(path.join(path.dirname(dest), f), { force: true });
        const tmp = `${dest}.${process.pid}.tmp`;
        await copy(kept.file, tmp, "the kept model");
        await rename(tmp, dest);
        const k = kept.meta;
        await rememberModel(d.filmDir, { id: base, file: rel, name: k.name, author: k.author, licence: k.licence, url: k.url });
        d.log(`subject model: ${k.name} (${k.source})`);
        const [x, y, z] = facts.size;
        const out = say(`Placed film/${rel}: ${k.name}, ${facts.triangles} triangles, ${x} × ${y} × ${z} m (width × height × depth). Main parts: ${facts.parts.join(", ") || "none named"}. Licence ${k.licence} by ${k.author}; the app adds the credit. Load it with GLTFLoader("./${rel}"), scale it to its real size, stand it on the ground, then check it with still from the front, side and back.`);
        const p = await preview(cand?.preview ?? null, d.sources);
        return p ? [...out, p] : out;
      }),
    },
  ];
}
