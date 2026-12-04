import { z } from "zod";

// SECURITY CONTROL: a built object's model file is made by a program that ran an AI's code, so nothing Blender says about
// it is trusted. The bytes are read here, outside Blender: a whole GLB with everything inside it, holding only what is
// named below, with every number pointing inside the file. Anything else, or any doubt, is refused. Pure: no IO.

export const OBJECT_NAME = /^[a-z][a-z0-9-]{1,30}$/;
export const MAX_MODEL_BYTES = 1_048_576;
export const MAX_TRIANGLES = 20_000;
const MAX_NODES = 200;
const MAX_MESHES = 200;
const MAX_PARTS = 400; // primitives of the whole file
const MAX_MATERIALS = 64;
const MAX_LIST = 1000; // accessors, bufferViews
const FAR = 1000; // metres: no object of at most 30 m needs a number this large
const NODE_NAME = /^[A-Za-z0-9_.-]{1,60}$/;
const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const DATA_CHUNK = 0x004e4942;
const FLOAT = 5126;
const INDEX_BYTES: Record<number, number> = { 5121: 1, 5123: 2, 5125: 4 };

const side = z.number().finite().min(0.05).max(30);
const place = z.number().finite().min(-30).max(30);
const degrees = z.number().finite().min(-360).max(360);
export const objectInfoSchema = z
  .object({
    size: z.tuple([side, side, side]),
    colours: z.array(z.string().regex(/^[0-9A-Fa-f]{6}$/)).max(6),
    wheels: z.boolean(),
    swing: z.object({ axis: z.enum(["x", "y", "z"]), closed: degrees, open: degrees, hinge: z.tuple([place, place, place]) }).strict().nullable(),
  })
  .strict();
export type ObjectInfo = z.infer<typeof objectInfoSchema>;

class Refused extends Error {}
function need(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Refused(why);
}

type Obj = Record<string, unknown>;
/** An object that has no key but these. */
function only(v: unknown, what: string, keys: string[]): Obj {
  need(typeof v === "object" && v !== null && !Array.isArray(v), `${what} is not an object`);
  const extra = Object.keys(v).find((k) => !keys.includes(k));
  need(extra === undefined, `${what} has "${extra?.slice(0, 40)}", which is not allowed`);
  return v as Obj;
}
function list(v: unknown, what: string, max: number): unknown[] {
  need(Array.isArray(v) && v.length <= max, `${what} is not a list of at most ${max}`);
  return v;
}
function whole(v: unknown, what: string, min = 0, max = MAX_MODEL_BYTES): number {
  need(typeof v === "number" && Number.isInteger(v) && v >= min && v <= max, `${what} is not a whole number from ${min} to ${max}`);
  return v;
}
function numbers(v: unknown, what: string, length: number): void {
  need(Array.isArray(v) && v.length === length && v.every((n) => typeof n === "number" && Math.abs(n) <= FAR), `${what} is not ${length} ordinary numbers`);
}
const text = (v: unknown, what: string) => need(v === undefined || (typeof v === "string" && v.length <= 200), `${what} is not a short text`);

/** No link outside the file and no add-on data, however deep. A loop and not a recursion: the nesting is not ours. */
function noOutsideData(root: unknown): void {
  const todo = [root];
  let seen = 0;
  while (todo.length) {
    const v = todo.pop();
    need(++seen <= 200_000, "the file holds too much");
    if (typeof v !== "object" || v === null) continue;
    for (const [k, child] of Object.entries(v)) {
      need(k !== "uri" && k !== "extensions" && k !== "extras" && k !== "extensionsUsed" && k !== "extensionsRequired", `"${k}" is not allowed anywhere`);
      todo.push(child);
    }
  }
}

function chunks(bytes: Buffer): { json: Buffer; data: Buffer } {
  need(bytes.length >= 12 && bytes.readUInt32LE(0) === MAGIC && bytes.readUInt32LE(4) === 2, "it is not a GLB version 2 file");
  need(bytes.readUInt32LE(8) === bytes.length, "the length in its header is not the file's length");
  let at = 12;
  const take = (type: number) => {
    need(at + 8 <= bytes.length && bytes.readUInt32LE(at + 4) === type, "it needs a JSON chunk and then one data chunk");
    const length = bytes.readUInt32LE(at);
    need(length % 4 === 0 && at + 8 + length <= bytes.length, "a chunk does not fit the file");
    const body = bytes.subarray(at + 8, at + 8 + length);
    at += 8 + length;
    return body;
  };
  const json = take(JSON_CHUNK);
  const data = take(DATA_CHUNK);
  need(at === bytes.length, "it has more than two chunks");
  return { json, data };
}

interface View { offset: number; length: number; stride: number | null }
interface Accessor { start: number; stride: number; count: number; componentType: number; type: "SCALAR" | "VEC3" }

function check(bytes: Buffer): void {
  const { json, data } = chunks(bytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(json));
  } catch {
    throw new Refused("its JSON chunk cannot be read as JSON");
  }
  noOutsideData(parsed);
  const top = only(parsed, "the file", ["asset", "scene", "scenes", "nodes", "meshes", "materials", "accessors", "bufferViews", "buffers"]);
  const asset = only(top.asset, "asset", ["generator", "version"]);
  need(asset.version === "2.0", "it is not glTF 2.0");
  text(asset.generator, "asset.generator");

  const buffers = list(top.buffers, "buffers", 1);
  need(buffers.length === 1, "it needs exactly one buffer");
  const bufferBytes = whole(only(buffers[0], "the buffer", ["byteLength"]).byteLength, "the buffer's length", 1);
  need(bufferBytes <= data.length, "the buffer is longer than the data in the file");

  const views = list(top.bufferViews, "bufferViews", MAX_LIST).map((raw): View => {
    const v = only(raw, "a bufferView", ["buffer", "byteOffset", "byteLength", "byteStride", "target"]);
    need(v.buffer === 0, "a bufferView points at another buffer");
    const offset = whole(v.byteOffset ?? 0, "a bufferView's offset");
    const length = whole(v.byteLength, "a bufferView's length", 1);
    need(offset + length <= bufferBytes, "a bufferView goes past the end of the data");
    const stride = v.byteStride === undefined ? null : whole(v.byteStride, "a byteStride", 4, 252);
    need(stride === null || stride % 4 === 0, "a byteStride is not a multiple of 4");
    if (v.target !== undefined) need(v.target === 34962 || v.target === 34963, "a bufferView's target is not known");
    return { offset, length, stride };
  });

  const accessors = list(top.accessors, "accessors", MAX_LIST).map((raw): Accessor => {
    const a = only(raw, "an accessor", ["bufferView", "byteOffset", "componentType", "count", "type", "min", "max"]);
    const view = views[whole(a.bufferView, "an accessor's bufferView", 0, views.length - 1)]!;
    const type = a.type;
    need(type === "SCALAR" || type === "VEC3", "an accessor's type is not SCALAR or VEC3");
    const componentType = whole(a.componentType, "an accessor's componentType", 0, 10_000);
    const one = componentType === FLOAT ? 4 : INDEX_BYTES[componentType];
    need(one, "an accessor's componentType is not known");
    const size = one * (type === "VEC3" ? 3 : 1);
    const stride = view.stride ?? size;
    const offset = whole(a.byteOffset ?? 0, "an accessor's offset");
    const count = whole(a.count, "an accessor's count", 1);
    need(stride >= size && (view.offset + offset) % one === 0, "an accessor's numbers are not in their places");
    need(offset + (count - 1) * stride + size <= view.length, "an accessor goes past its bufferView");
    for (const k of ["min", "max"] as const) if (a[k] !== undefined) numbers(a[k], `an accessor's ${k}`, type === "VEC3" ? 3 : 1);
    return { start: view.offset + offset, stride, count, componentType, type };
  });
  const accessor = (v: unknown, what: string) => {
    const i = whole(v, what, 0, accessors.length - 1);
    return { i, ...accessors[i]! };
  };

  const materials = list(top.materials ?? [], "materials", MAX_MATERIALS);
  for (const raw of materials) {
    const m = only(raw, "a material", ["name", "doubleSided", "pbrMetallicRoughness"]);
    text(m.name, "a material's name");
    need(m.doubleSided === undefined || typeof m.doubleSided === "boolean", "doubleSided is not yes or no");
    if (m.pbrMetallicRoughness === undefined) continue;
    const p = only(m.pbrMetallicRoughness, "a material's colour", ["baseColorFactor", "metallicFactor", "roughnessFactor"]);
    if (p.baseColorFactor !== undefined) numbers(p.baseColorFactor, "baseColorFactor", 4);
    for (const k of ["metallicFactor", "roughnessFactor"] as const) if (p[k] !== undefined) numbers([p[k]], k, 1);
  }

  const points = new Set<number>(); // accessors already found to hold ordinary numbers
  const finite = (a: Accessor & { i: number }) => {
    if (points.has(a.i)) return;
    for (let n = 0; n < a.count; n++) {
      for (let c = 0; c < 3; c++) need(Math.abs(data.readFloatLE(a.start + n * a.stride + c * 4)) <= FAR, "a point or normal is not an ordinary number");
    }
    points.add(a.i);
  };
  let parts = 0;
  let allTriangles = 0;
  const meshes = list(top.meshes, "meshes", MAX_MESHES).map((raw) => {
    const mesh = only(raw, "a mesh", ["name", "primitives"]);
    text(mesh.name, "a mesh's name");
    let triangles = 0;
    for (const rawPart of list(mesh.primitives, "primitives", MAX_PARTS)) {
      need(++parts <= MAX_PARTS, "it has too many parts");
      const p = only(rawPart, "a primitive", ["attributes", "indices", "material", "mode"]);
      need(p.mode === undefined || p.mode === 4, "a part is not made of triangles");
      const attributes = only(p.attributes, "attributes", ["POSITION", "NORMAL"]);
      const position = accessor(attributes.POSITION, "POSITION");
      need(position.type === "VEC3" && position.componentType === FLOAT, "POSITION is not points");
      finite(position);
      if (attributes.NORMAL !== undefined) {
        const normal = accessor(attributes.NORMAL, "NORMAL");
        need(normal.type === "VEC3" && normal.componentType === FLOAT && normal.count === position.count, "NORMAL does not match POSITION");
        finite(normal);
      }
      if (p.material !== undefined) whole(p.material, "a part's material", 0, materials.length - 1);
      need(p.indices !== undefined, "a part has no indices");
      const indices = accessor(p.indices, "indices");
      need(indices.type === "SCALAR" && indices.componentType !== FLOAT && indices.count % 3 === 0, "indices do not make whole triangles");
      // Counted before the indices are read, so the reading is limited too.
      triangles += indices.count / 3;
      allTriangles += indices.count / 3;
      need(allTriangles <= MAX_TRIANGLES, "it has too many triangles");
      const one = INDEX_BYTES[indices.componentType]!;
      for (let n = 0; n < indices.count; n++) need(data.readUIntLE(indices.start + n * indices.stride, one) < position.count, "an index points past the last point");
    }
    return triangles;
  });

  const rawNodes = list(top.nodes, "nodes", MAX_NODES);
  const hasParent = new Set<number>();
  let drawn = 0;
  const children = rawNodes.map((raw, i) => {
    const node = only(raw, "a node", ["name", "mesh", "children", "translation", "rotation", "scale"]);
    need(typeof node.name === "string" && NODE_NAME.test(node.name), "a node's name is missing or has characters that are not allowed");
    if (node.mesh !== undefined) drawn += meshes[whole(node.mesh, "a node's mesh", 0, meshes.length - 1)]!;
    need(drawn <= MAX_TRIANGLES, "it has too many triangles");
    if (node.translation !== undefined) numbers(node.translation, "a translation", 3);
    if (node.rotation !== undefined) numbers(node.rotation, "a rotation", 4);
    if (node.scale !== undefined) numbers(node.scale, "a scale", 3);
    return list(node.children ?? [], "children", MAX_NODES).map((c) => {
      const child = whole(c, "a child", 0, rawNodes.length - 1);
      need(child !== i && !hasParent.has(child), "a node has two parents or is its own child");
      hasParent.add(child);
      return child;
    });
  });
  // Every node has at most one parent, so a ring is exactly what cannot be reached from the nodes with none.
  const todo = rawNodes.map((_, i) => i).filter((i) => !hasParent.has(i));
  let reached = 0;
  while (todo.length) {
    reached++;
    todo.push(...children[todo.pop()!]!);
  }
  need(reached === rawNodes.length, "its nodes go round in a ring");

  const scenes = list(top.scenes, "scenes", 1);
  need(scenes.length === 1 && (top.scene === undefined || top.scene === 0), "it needs exactly one scene");
  const scene = only(scenes[0], "the scene", ["name", "nodes"]);
  text(scene.name, "the scene's name");
  const roots = list(scene.nodes ?? [], "the scene's nodes", MAX_NODES).map((n) => whole(n, "a scene's node", 0, rawNodes.length - 1));
  need(new Set(roots).size === roots.length && roots.every((r) => !hasParent.has(r)), "the scene lists a node twice or a node that has a parent");
}

/**
 * The same file with its JSON written again by us, which is what gets kept: Blender reads it with another program than
 * this check, and the two must not disagree (3.0 for 3, a key written twice). Only for a file that passed modelProblem.
 */
export function cleanModel(bytes: Buffer): Buffer {
  const { json, data } = chunks(bytes);
  const text = Buffer.from(JSON.stringify(JSON.parse(json.toString("utf8"))));
  const chunk = (type: number, body: Buffer, pad: number) => {
    const full = Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4, pad)]);
    const head = Buffer.alloc(8);
    head.writeUInt32LE(full.length, 0);
    head.writeUInt32LE(type, 4);
    return Buffer.concat([head, full]);
  };
  const parts = [chunk(JSON_CHUNK, text, 0x20), chunk(DATA_CHUNK, data, 0)];
  const head = Buffer.alloc(12);
  head.writeUInt32LE(MAGIC, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + parts[0]!.length + parts[1]!.length, 8);
  return Buffer.concat([head, ...parts]);
}

/** Null when the file is safe to keep and load; otherwise a plain reason. */
export function modelProblem(bytes: Buffer): string | null {
  if (bytes.length > MAX_MODEL_BYTES) return "The model file is too big (over 1 MB).";
  try {
    check(bytes);
    return null;
  } catch (e) {
    return `The model file was refused: ${e instanceof Refused ? e.message : "it could not be read"}.`;
  }
}
