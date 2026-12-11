// Free 3D models for Anything in 3D films: search three sources, keep only licences the owner may publish (CC0, CC-BY,
// public domain), and say which files to download. Nothing here opens a model file: that happens in the sealed box.
// The Sketchfab key goes to api.sketchfab.com only, in a Token header, and only to download; searching needs no key.
import type { SafeFetch } from "@/server/providers/voice/eleven-types";
import NASA_INDEX from "./nasa-index.json";

export type ModelSource = "sketchfab" | "nasa" | "polyhaven" | "kept";
export interface ModelCandidate {
  id: string; // <source>:<source id>
  source: ModelSource;
  name: string;
  licence: "CC0" | "CC-BY" | "public domain";
  author: string;
  url: string;
  triangles: number | null;
  bytes: number | null;
  preview: string | null;
}
export interface SourceDeps { fetch: SafeFetch; getKey: () => Promise<string | null> }

export const MAX_MODEL_BYTES = 100 * 1024 * 1024;
const MAX_FOUND = 8;
const API = { sketchfab: "api.sketchfab.com", polyhaven: "api.polyhaven.com" } as const;
const NASA_RAW = "https://raw.githubusercontent.com/nasa/NASA-3D-Resources/master/";
/** Hosts model files and previews may come from. Sketchfab's download links point at its storage bucket. */
export const DOWNLOAD_HOSTS: readonly string[] = ["sketchfab-prod-media.s3.amazonaws.com", "media.sketchfab.com", "dl.polyhaven.org", "cdn.polyhaven.com", "raw.githubusercontent.com"];
const OPTS = { timeoutMs: 20_000, maxRedirects: 0 };
// Sketchfab's search gives the licence label; its model page gives the slug. Both name the same few licences.
const SKETCHFAB_LABELS: Record<string, string> = { "CC Attribution": "by", "CC0 Public Domain": "cc0" };

export function licenceOf(source: ModelSource, raw: string): ModelCandidate["licence"] | null {
  if (source === "nasa") return "public domain";
  if (source === "polyhaven") return "CC0";
  if (source === "sketchfab") return raw === "cc0" ? "CC0" : raw === "by" ? "CC-BY" : null;
  return null;
}

/** The download host check: https, and a host on the fixed list. */
export function checkDownloadUrl(url: string): string {
  let u: URL;
  try { u = new URL(url); } catch { throw new Error("A model link is not a valid address."); }
  if (u.protocol !== "https:" || !DOWNLOAD_HOSTS.includes(u.hostname)) throw new Error(`A model link points at ${u.hostname}, which is not a model download host.`);
  return u.href;
}

async function getJson(deps: SourceDeps, url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await deps.fetch(url, { method: "GET", headers: { accept: "application/json", ...headers } }, OPTS);
  if (!res.ok) { await res.body?.cancel().catch(() => undefined); throw new Error(`${new URL(url).hostname} answered ${res.status}.`); }
  return res.json();
}

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
/** Every word of the request appears somewhere in the text. */
export const matches = (what: string, text: string) => { const want = words(what), have = new Set(words(text)); return want.length > 0 && want.every((w) => have.has(w) || have.has(w.replace(/s$/, ""))); };

interface SfHit { uid: string; name: string; license?: { label?: string }; faceCount?: number; viewerUrl?: string; user?: { username?: string; displayName?: string }; archives?: Record<string, { size?: number } | undefined>; thumbnails?: { images?: Array<{ url: string; width: number }> } }

async function searchSketchfab(what: string, deps: SourceDeps): Promise<ModelCandidate[]> {
  const q = new URLSearchParams({ type: "models", q: what, downloadable: "true", count: "24" });
  q.append("licenses", "by"); q.append("licenses", "cc0");
  const data = (await getJson(deps, `https://${API.sketchfab}/v3/search?${q}`)) as { results?: SfHit[] };
  const out: ModelCandidate[] = [];
  for (const h of data.results ?? []) {
    const licence = licenceOf("sketchfab", SKETCHFAB_LABELS[h.license?.label ?? ""] ?? "");
    const bytes = h.archives?.glb?.size ?? h.archives?.gltf?.size ?? null;
    if (!licence || !/^[\w-]{1,64}$/.test(h.uid)) continue;
    if (bytes !== null && bytes > MAX_MODEL_BYTES) continue;
    const thumbs = [...(h.thumbnails?.images ?? [])].sort((a, b) => Math.abs(a.width - 512) - Math.abs(b.width - 512));
    out.push({ id: `sketchfab:${h.uid}`, source: "sketchfab", name: h.name, licence, author: h.user?.displayName || h.user?.username || "unknown", url: h.viewerUrl ?? `https://sketchfab.com/3d-models/${h.uid}`, triangles: h.faceCount ?? null, bytes, preview: thumbs[0]?.url ?? null });
  }
  return out;
}

function searchNasa(what: string): ModelCandidate[] {
  return (NASA_INDEX as Array<{ id: string; name: string; path: string; bytes: number | null }>)
    .filter((m) => matches(what, m.name) && (m.bytes ?? 0) <= MAX_MODEL_BYTES)
    .map((m) => ({ id: `nasa:${m.id}`, source: "nasa" as const, name: m.name, licence: "public domain" as const, author: "NASA", url: `https://github.com/nasa/NASA-3D-Resources/tree/master/${encodeURI(m.path.split("/").slice(0, -1).join("/"))}`, triangles: null, bytes: m.bytes, preview: null }));
}

interface PhAsset { name: string; tags?: string[]; categories?: string[]; polycount?: number; authors?: Record<string, string> }

async function searchPolyHaven(what: string, deps: SourceDeps): Promise<ModelCandidate[]> {
  const data = (await getJson(deps, `https://${API.polyhaven}/assets?type=models`)) as Record<string, PhAsset>;
  return Object.entries(data)
    .filter(([id, a]) => /^[\w-]{1,80}$/.test(id) && matches(what, [a.name, ...(a.tags ?? []), ...(a.categories ?? [])].join(" ")))
    .map(([id, a]) => ({ id: `polyhaven:${id}`, source: "polyhaven" as const, name: a.name, licence: "CC0" as const, author: Object.keys(a.authors ?? {}).join(", ") || "Poly Haven", url: `https://polyhaven.com/a/${id}`, triangles: a.polycount ?? null, bytes: null, preview: `https://cdn.polyhaven.com/asset_img/thumbs/${id}.png?width=512` }));
}

/** Up to 8 usable models: exact NASA and Poly Haven matches first, then Sketchfab. A source that fails is noted, not fatal. */
export async function searchModels(what: string, deps: SourceDeps): Promise<{ found: ModelCandidate[]; notes: string[] }> {
  const notes: string[] = [];
  const nasa = searchNasa(what);
  const ph = await searchPolyHaven(what, deps).catch((e: unknown) => { notes.push(`Poly Haven search failed: ${(e as Error).message}`); return []; });
  let sf: ModelCandidate[] = [];
  if (!(await deps.getKey())) notes.push("Sketchfab was not searched: no Sketchfab key is saved (Settings, Keys, 3D models).");
  else sf = await searchSketchfab(what, deps).catch((e: unknown) => { notes.push(`Sketchfab search failed: ${(e as Error).message}`); return []; });
  return { found: [...nasa, ...ph, ...sf].slice(0, MAX_FOUND), notes };
}

const safeName = (name: string) => {
  if (!/^[\w.-]+(\/[\w.-]+)*$/.test(name) || name.split("/").some((p) => p === "." || p === "..")) throw new Error(`A model file has a name that is not allowed: ${name.slice(0, 80)}`);
  return name;
};

/** The files to fetch for one model, each a checked https link. Sketchfab's licence is read again here, at download time. */
export async function downloadFiles(c: ModelCandidate, deps: SourceDeps): Promise<Array<{ name: string; url: string }>> {
  const sourceId = c.id.slice(c.source.length + 1);
  if (!c.id.startsWith(`${c.source}:`) || !/^[\w-]{1,80}$/.test(sourceId)) throw new Error("That model id is not one find_model gave.");
  if (c.source === "sketchfab") {
    const key = await deps.getKey();
    if (!key) throw new Error("Sketchfab models need a free Sketchfab key: save one in Settings, Keys, 3D models.");
    const model = (await getJson(deps, `https://${API.sketchfab}/v3/models/${sourceId}`)) as { license?: { slug?: string; label?: string } };
    if (!licenceOf("sketchfab", model.license?.slug ?? "")) throw new Error(`This model's licence is now ${model.license?.label ?? model.license?.slug ?? "unknown"}; only CC0 and CC Attribution models can be used.`);
    const dl = (await getJson(deps, `https://${API.sketchfab}/v3/models/${sourceId}/download`, { authorization: `Token ${key}` })) as Record<string, { url?: string; size?: number } | undefined>;
    const pick = dl.glb?.url ? { ...dl.glb, name: "model.glb" } : dl.gltf?.url ? { ...dl.gltf, name: "model.zip" } : null;
    if (!pick?.url) throw new Error("Sketchfab gave no download for this model.");
    if ((pick.size ?? 0) > MAX_MODEL_BYTES) throw new Error("This model is bigger than 100 MB.");
    return [{ name: pick.name, url: checkDownloadUrl(pick.url) }];
  }
  if (c.source === "polyhaven") {
    const files = (await getJson(deps, `https://${API.polyhaven}/files/${sourceId}`)) as { gltf?: Record<string, { gltf?: { url?: string; include?: Record<string, { url?: string }> } }> };
    const g = files.gltf?.["1k"]?.gltf;
    if (!g?.url) throw new Error("Poly Haven has no 1k glTF for this model.");
    return [
      { name: safeName(decodeURIComponent(new URL(g.url).pathname.split("/").pop() ?? "")), url: checkDownloadUrl(g.url) },
      ...Object.entries(g.include ?? {}).map(([name, f]) => ({ name: safeName(name), url: checkDownloadUrl(f.url ?? "") })),
    ];
  }
  if (c.source === "nasa") {
    const m = (NASA_INDEX as Array<{ id: string; path: string }>).find((x) => x.id === sourceId);
    if (!m) throw new Error("That NASA model is not in the list.");
    return [{ name: "model.glb", url: checkDownloadUrl(NASA_RAW + m.path.split("/").map(encodeURIComponent).join("/")) }];
  }
  throw new Error("Kept models are already in the app's model store.");
}

/** Fetch one checked file link with no headers; one redirect is followed only to another download host. */
export async function getDownload(url: string, deps: Pick<SourceDeps, "fetch">, timeoutMs = 120_000, signal?: AbortSignal): Promise<Response> {
  const first = await deps.fetch(checkDownloadUrl(url), { method: "GET", ...(signal && { signal }) }, { timeoutMs, maxRedirects: 0 });
  if (![301, 302, 303, 307, 308].includes(first.status)) return first;
  const to = first.headers.get("location");
  await first.body?.cancel().catch(() => undefined);
  if (!to) throw new Error("A model download redirected nowhere.");
  return deps.fetch(checkDownloadUrl(new URL(to, url).href), { method: "GET", ...(signal && { signal }) }, { timeoutMs, maxRedirects: 0 });
}
