// The cut-open ground at the front of a place (World._front and World.ground): the front strip of the surface, the
// layers seen from the side with stones in them, rooms cut into them, and the grass over the edge.
import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { dress } from "./surfaces.js";
import { noise } from "./noise.js";
import { box } from "./shapes.js";
import { faceQuads, groundLayers, random, sandHeight } from "./maths.js";

/** A material of the place; the last word of its name says which surface it has. */
export function colour(surfaces, name, tint, rough = 0.85) {
  const m = new THREE.MeshStandardMaterial({ name, roughness: rough, color: Array.isArray(tint) ? new THREE.Color().setRGB(...tint) : `#${tint}` });
  // the walls of a hole and the cut face lie exactly where the top strip of ground does: the strip must win
  if (/^(hole|ground)_/.test(name)) Object.assign(m, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 });
  return dress(m, surfaces, true);
}

function mesh(name, points, index, material, smooth = false) {
  let geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(index);
  if (!smooth) geometry = geometry.toNonIndexed();
  geometry.computeVertexNormals();
  const o = new THREE.Mesh(geometry, material);
  o.name = name;
  o.castShadow = o.receiveShadow = true;
  return o;
}

const quads = (n) => Array.from({ length: n }, (_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k)).flat();

/** A knobbly round lump: radius r, drawn out by shape, bumped by amount, moved to at. */
function lump(r, shape, amount, scale, shift, at) {
  let g = new THREE.IcosahedronGeometry(r, 1);
  g.deleteAttribute("uv");
  g.deleteAttribute("normal");
  g = mergeVertices(g); // one point for each corner, so the lump is smooth
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const v = [p.getX(i), p.getY(i), p.getZ(i)];
    const bump = 1 + amount * noise(...v.map((c, k) => (c / r) * scale + shift[k]));
    p.setXYZ(i, ...v.map((c, k) => c * shape[k] * bump + at[k]));
  }
  g.computeVertexNormals();
  return g;
}

/** One mesh of many lumps: one thing to draw. */
function heap(name, lumps, material) {
  const o = new THREE.Mesh(mergeGeometries(lumps), material);
  o.name = name;
  o.castShadow = o.receiveShadow = true;
  for (const g of lumps) g.dispose();
  return o;
}

/** Ground that follows the sand, from x = a to b and y = 0 to back, in steps of 0.2 m. */
function slope(name, a, b, back, material) {
  const steps = (p, q) => {
    const n = Math.max(1, Math.ceil((q - p) / 0.2));
    return Array.from({ length: n + 1 }, (_, i) => p + ((q - p) * i) / n);
  };
  const [xs, ys] = [steps(a, b), steps(0, back)];
  const points = ys.flatMap((y) => xs.flatMap((x) => [x, y, sandHeight(x, y)]));
  const index = [];
  for (let j = 0; j < ys.length - 1; j++) {
    for (let i = 0; i < xs.length - 1; i++) {
      const n = j * xs.length + i;
      index.push(n, n + 1, n + xs.length + 1, n, n + xs.length + 1, n + xs.length);
    }
  }
  return mesh(name, points, index, material, true);
}

function front(spec, surfaces, holes) {
  const { back, name, colour: tint, rough } = spec.front;
  const material = colour(surfaces, name, tint, rough);
  const open = holes.filter((h) => h[3] > -0.05).map((h) => [h[0], h[1]]).sort((a, b) => a[0] - b[0]);
  const out = [];
  let x = -60;
  for (const [a, b] of [...open, [60, 60]]) {
    if (a > x) out.push(spec.sink ? slope("front", x, a, back, material) : box("front", x, a, 0, back, -0.12, 0, material, 0));
    x = Math.max(x, b);
  }
  return out;
}

/**
 * The meshes of the open ground. spec: the place's ground (its json). layers: [[kind, metres thick], ...] from the top.
 * holes: [[x0, x1, z0, z1], ...]. walls=false: the caller draws the rooms' walls.
 */
export function buildGround(spec, surfaces, cut, layers, holes = [], { walls = true } = {}) {
  const used = groundLayers(spec, cut, layers);
  const rnd = random("ground");
  const half = spec.half;
  const out = front(spec, surfaces, holes);
  // only the beach sinks: its ground's top follows the sand
  const top = spec.sink ? (x) => sandHeight(x, 0) : () => 0;
  for (const layer of faceQuads(used, holes, half, top, spec.sink)) {
    const { kind, low, thick, last, edge } = layer;
    const [tint, , , , stones, stoneColours] = spec.stones[kind];
    const points = layer.quads.flatMap((q) => q.flatMap(([x, z]) => [x, 0, z]));
    out.push(mesh(`face_${kind}`, points, quads(layer.quads.length), colour(surfaces, `ground_${kind}`, tint, 0.95)));
    // stones pressed into it
    const made = new Map(stoneColours.map((s) => [s, []]));
    const count = Math.floor(stones * 2 * half * thick);
    for (let n = 0; n < count; n++) {
      const x = rnd.uniform(-half, half);
      const z = rnd.uniform(low + 0.1, layer.top - 0.12) + (last ? 0 : top(x));
      if (spec.sink && z > edge(x) - 0.12) continue;
      const r = rnd.uniform(0.025, 0.085) * (kind === "rock" || kind === "wetrock" ? 1.4 : 1);
      if (holes.some(([x0, x1, z0, z1]) => x0 - r < x && x < x1 + r && z0 - r < z && z < z1 + r)) continue;
      const list = made.get(rnd.choice(stoneColours));
      const flat = rnd.uniform(0.6, 0.9);
      const wide = rnd.uniform(1, 1.4);
      list.push(lump(r, [wide, 0.55, flat], 0.25, 1.3, [x * 7, 0, z * 7], [x, 0.005, z]));
    }
    for (const [s, list] of made) if (list.length) out.push(heap("stones", list, colour(surfaces, "stones", s, 0.8)));
  }
  if (walls) {
    const inside = colour(surfaces, "hole_soil", "4A372A", 0.95);
    const d = spec.hole;
    for (const [x0, x1, z0, z1] of holes) {
      const v = [[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1], [x0, d, z0], [x1, d, z0], [x1, d, z1], [x0, d, z1]];
      const faces = [[4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [0, 4, 7, 3], ...(z1 < -0.05 ? [[3, 7, 6, 2]] : [])];
      out.push(mesh("hole", faces.flatMap((f) => f.flatMap((i) => v[i])), quads(faces.length), inside));
    }
  }
  if (spec.lip) {
    // grass hanging over the edge
    const lumps = [];
    for (let x = -half; x < half; ) {
      const r = rnd.uniform(0.09, 0.15);
      if (!holes.some(([x0, x1, , z1]) => x0 - 0.05 < x && x < x1 + 0.05 && z1 > -0.05)) {
        lumps.push(lump(r, [1.5, 0.6, 0.62], 0.5, 2, [x * 5, 0, 0], [x, 0.03, -0.015]));
      }
      x += r * 1.25;
    }
    out.push(heap("lip", lumps, colour(surfaces, "lip_grass", spec.lip, 0.9)));
  }
  return out;
}
