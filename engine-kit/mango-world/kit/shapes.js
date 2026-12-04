// The kit's own shapes and materials (kit.py: mat, flat, box, ball, cyl, tube, from_bm). Everything is in Blender's
// coordinates; the caller links it into the world.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { FilmError, hex, tubeRings } from "./maths.js";

const SIDES = 12; // round a tube

export function mat(name, colour, { rough = 0.5, metal = 0, alpha = 1, glow = 0 } = {}) {
  const tint = hex(colour);
  const m = new THREE.MeshStandardMaterial({
    name, color: tint, roughness: rough, metalness: metal, emissive: tint, emissiveIntensity: glow,
    side: THREE.DoubleSide, // as Blender draws both sides
  });
  if (alpha < 1) Object.assign(m, { transparent: true, opacity: alpha, depthWrite: false });
  return m;
}

/** A colour that no light changes. */
export function flat(name, colour) {
  return new THREE.MeshBasicMaterial({ name, color: hex(colour), side: THREE.DoubleSide });
}

function solid(name, geometry, material) {
  const o = new THREE.Mesh(geometry, material);
  o.name = name;
  o.rotation.order = "ZYX"; // Blender's "XYZ": turned round x first
  o.castShadow = !material.transparent;
  o.receiveShadow = true;
  return o;
}

export function box(name, x0, x1, y0, y1, z0, z1, material, bevel = 0.03) {
  const size = [x1 - x0, y1 - y0, z1 - z0].map(Math.abs);
  const radius = Math.min(bevel, Math.min(...size) * 0.49);
  const o = solid(name, radius > 0 ? new RoundedBoxGeometry(...size, 3, radius) : new THREE.BoxGeometry(...size), material);
  o.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return o;
}

export function ball(name, loc, scale, material, sub = 3) {
  // Blender's subdivisions halve each edge; three counts the cuts of an edge
  const geometry = new THREE.IcosahedronGeometry(1, 2 ** Math.max(0, sub - 1) - 1);
  geometry.setAttribute("normal", geometry.attributes.position.clone()); // smooth, even with few faces
  const o = solid(name, geometry, material);
  o.position.set(...loc);
  o.scale.set(...(Array.isArray(scale) ? scale : [scale, scale, scale]));
  return o;
}

export function cyl(name, loc, r, h, material, { r2 = r, seg = 48, rot = [0, 0, 0], cap = true } = {}) {
  const geometry = new THREE.CylinderGeometry(r2, r, h, seg, 1, !cap).rotateX(Math.PI / 2); // along Z, r at the bottom
  const o = solid(name, geometry, material);
  o.position.set(...loc);
  o.rotation.set(...rot, "ZYX");
  return o;
}

/** Writes the rings round a line of points into the tube, with both ends closed. */
function ringed(geometry, points, radius) {
  const rings = tubeRings(points, radius, SIDES);
  const n = points.length;
  const out = geometry.attributes.position.array;
  const normals = geometry.attributes.normal.array;
  let k = 0;
  const put = (point, normal) => {
    out.set(point, k);
    normals.set(normal, k);
    k += 3;
  };
  for (const ring of rings) for (const v of ring) put(v.point, v.normal);
  for (const [i, other] of [[0, 1], [n - 1, n - 2]]) {
    const away = new THREE.Vector3(...points[i]).sub(new THREE.Vector3(...points[other])).normalize().toArray();
    for (const v of rings[i]) put(v.point, away);
    put(points[i], away);
  }
  geometry.attributes.position.needsUpdate = true;
  geometry.attributes.normal.needsUpdate = true;
  geometry.computeBoundingSphere();
}

export function tube(name, points, radius, material) {
  const n = points.length;
  const count = n * SIDES + 2 * (SIDES + 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const index = [];
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < SIDES; j++) {
      const a = i * SIDES + j;
      const b = i * SIDES + ((j + 1) % SIDES);
      index.push(a, b, b + SIDES, a, b + SIDES, a + SIDES);
    }
  }
  for (const [end, flip] of [[0, true], [1, false]]) {
    const start = n * SIDES + end * (SIDES + 1);
    for (let j = 0; j < SIDES; j++) {
      const a = start + j;
      const b = start + ((j + 1) % SIDES);
      index.push(...(flip ? [start + SIDES, b, a] : [start + SIDES, a, b]));
    }
  }
  geometry.setIndex(index);
  ringed(geometry, points, radius);
  const o = solid(name, geometry, material);
  o.userData.tube = { count: n, radius };
  return o;
}

export function setPts(o, points) {
  const { count, radius } = o.userData.tube;
  if (points.length !== count) throw new FilmError(`kit.setPts needs the same number of points as the tube was made with (${count}).`);
  ringed(o.geometry, points, radius);
}

export function mesh(name, points, faces, material, smooth = false) {
  let geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points.flat(), 3));
  // faces of more than three points are split as a fan: right for flat, convex faces
  geometry.setIndex(faces.flatMap((f) => f.slice(2).flatMap((c, i) => [f[0], f[i + 1], c])));
  if (!smooth) geometry = geometry.toNonIndexed();
  geometry.computeVertexNormals();
  return solid(name, geometry, material);
}
