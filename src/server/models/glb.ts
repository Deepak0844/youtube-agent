// Facts about a slimmed GLB, read from its JSON part only: the app never loads the geometry or textures (that happens in the
// box and the film's page). It says whether the file still needs outside files or a decoder, how many triangles it has, its
// size in metres and the names of its main parts.

type Num16 = number[];
interface Node { name?: string; mesh?: number; children?: number[]; matrix?: Num16; translation?: number[]; rotation?: number[]; scale?: number[] }
interface Gltf {
  asset?: { version?: string };
  scene?: number; scenes?: Array<{ nodes?: number[] }>; nodes?: Node[];
  meshes?: Array<{ primitives?: Array<{ attributes?: Record<string, number>; indices?: number; mode?: number }> }>;
  accessors?: Array<{ count?: number; min?: number[]; max?: number[] }>;
  buffers?: Array<{ uri?: string }>; images?: Array<{ uri?: string }>;
  extensionsRequired?: string[];
}
/** One mesh node of the model. `n` numbers the biggest first (1..30); `node` is its index in the file, which the kit maps to. */
export interface Piece { n: number; node: number; triangles: number; size: [number, number, number]; center: [number, number, number] }
export interface GlbFacts { outside: string[]; decoders: string[]; triangles: number; size: [number, number, number]; parts: string[]; pieces: Piece[]; smallPieces: number }
const MAX_PIECES = 30;
const r2 = (v: number) => Math.round(v * 100) / 100;

const MAX_JSON = 16 * 1024 * 1024;
const DECODERS = ["KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_texture_basisu", "EXT_texture_webp", "EXT_texture_avif", "KHR_materials_pbrSpecularGlossiness"]; // the last: three.js no longer reads it

function trs(n: Node): Num16 {
  if (n.matrix?.length === 16) return n.matrix;
  const [tx = 0, ty = 0, tz = 0] = n.translation ?? [], [x = 0, y = 0, z = 0, w = 1] = n.rotation ?? [], [sx = 1, sy = 1, sz = 1] = n.scale ?? [];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}
const mul = (a: Num16, b: Num16): Num16 => Array.from({ length: 16 }, (_, i) => { const c = Math.floor(i / 4), r = i % 4; let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!; return s; });
const apply = (m: Num16, [x, y, z]: number[]) => [0, 1, 2].map((r) => m[r]! * x! + m[4 + r]! * y! + m[8 + r]! * z! + m[12 + r]!);

export function glbFacts(buf: Buffer): GlbFacts {
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) throw new Error("This is not a GLB file.");
  if (buf.readUInt32LE(4) !== 2) throw new Error("This GLB is not glTF version 2.");
  const len = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a || len > MAX_JSON || 20 + len > buf.length) throw new Error("This GLB's description part is missing or too big.");
  const g = JSON.parse(buf.subarray(20, 20 + len).toString("utf8")) as Gltf;
  const outside = [...(g.buffers ?? []), ...(g.images ?? [])].map((x) => x.uri).filter((u): u is string => typeof u === "string" && !u.startsWith("data:"));
  const decoders = (g.extensionsRequired ?? []).filter((e) => DECODERS.includes(e));
  const nodes = g.nodes ?? [], acc = g.accessors ?? [];
  let triangles = 0;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], names: string[] = [];
  const found: Array<{ node: number; triangles: number; lo: number[]; hi: number[] }> = [];
  // A node is visited once: a hostile file whose nodes list each other (or themselves) as children cannot loop.
  const seen = new Set<number>();
  const visit = (i: number, parent: Num16, depth: number) => {
    const n = nodes[i];
    if (!n || depth > 64 || seen.has(i) || seen.size >= 10_000) return;
    seen.add(i);
    const m = mul(parent, trs(n));
    if (typeof n.name === "string" && n.name && depth <= 3 && names.length < 12 && !names.includes(n.name)) names.push(n.name.replace(/[\p{Cc}\p{Cf}]+/gu, " ").slice(0, 60));
    const piece = { node: i, triangles: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] };
    for (const p of (n.mesh !== undefined ? g.meshes?.[n.mesh]?.primitives : undefined) ?? []) {
      const pos = p.attributes?.POSITION !== undefined ? acc[p.attributes.POSITION] : undefined;
      const count = (p.indices !== undefined ? acc[p.indices]?.count : pos?.count) ?? 0, mode = p.mode ?? 4;
      const t = mode === 4 ? Math.floor(count / 3) : mode === 5 || mode === 6 ? Math.max(count - 2, 0) : 0;
      triangles += t;
      piece.triangles += t;
      if (pos?.min?.length === 3 && pos.max?.length === 3) {
        for (const c of [0, 1, 2, 3, 4, 5, 6, 7]) {
          const w = apply(m, [c & 1 ? pos.max[0]! : pos.min[0]!, c & 2 ? pos.max[1]! : pos.min[1]!, c & 4 ? pos.max[2]! : pos.min[2]!]);
          for (const k of [0, 1, 2]) {
            lo[k] = Math.min(lo[k]!, w[k]!); hi[k] = Math.max(hi[k]!, w[k]!);
            piece.lo[k] = Math.min(piece.lo[k]!, w[k]!); piece.hi[k] = Math.max(piece.hi[k]!, w[k]!);
          }
        }
      }
    }
    if (n.mesh !== undefined) found.push(piece);
    for (const c of n.children ?? []) visit(c, m, depth + 1);
  };
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const i of g.scenes?.[g.scene ?? 0]?.nodes ?? nodes.map((_, k) => k)) visit(i, I, 0);
  const size = [0, 1, 2].map((k) => (Number.isFinite(lo[k]) ? Math.round((hi[k]! - lo[k]!) * 100) / 100 : 0)) as [number, number, number];
  found.sort((a, b) => b.triangles - a.triangles || a.node - b.node);
  const pieces = found.slice(0, MAX_PIECES).map((p, k): Piece => {
    const ok = Number.isFinite(p.lo[0]);
    return { n: k + 1, node: p.node, triangles: p.triangles,
      size: [0, 1, 2].map((j) => (ok ? r2(p.hi[j]! - p.lo[j]!) : 0)) as [number, number, number],
      center: [0, 1, 2].map((j) => (ok ? r2((p.hi[j]! + p.lo[j]!) / 2) : 0)) as [number, number, number] };
  });
  return { outside, decoders, triangles, size, parts: names, pieces, smallPieces: Math.max(found.length - MAX_PIECES, 0) };
}
