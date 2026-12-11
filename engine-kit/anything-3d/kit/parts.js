// Detail parts for code-built subjects: each returns a THREE.Group, placed at the origin, so a hand-built
// machine has real wheels, lights and grilles instead of plain boxes. Position and rotate the group yourself.
import { THREE, mat, shapes, add } from "./real.js";

/** A road wheel facing +z: treaded tyre, rim, hub and wheel nuts. r = outer radius, width = tyre width. */
export function wheel({ r = 0.56, width = 0.34, tread = 30, nuts = 10, rim = mat.steel() } = {}) {
  const g = new THREE.Group();
  const tyre = mat.rubber(), hub = mat.chrome(), rr = r * 0.75;
  add(g, new THREE.TorusGeometry(rr, r - rr, 24, 64), tyre);
  add(g, new THREE.CylinderGeometry(rr + 0.01, rr + 0.01, width, 48), tyre, [0, 0, 0], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < tread; i++) {
    const a = (i / tread) * Math.PI * 2;
    add(g, shapes.rbox(r * 0.05, (Math.PI * r / tread) * 1.1, width * 0.62, 0.008), tyre, [Math.cos(a) * r * 0.975, Math.sin(a) * r * 0.975, 0], [0, 0, a]);
  }
  add(g, new THREE.CylinderGeometry(r * 0.55, r * 0.55, width * 1.06, 40), rim, [0, 0, 0], [Math.PI / 2, 0, 0]);
  add(g, new THREE.CylinderGeometry(r * 0.21, r * 0.28, width * 0.35, 24), hub, [0, 0, width * 0.6], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < nuts; i++) {
    const a = (i / nuts) * Math.PI * 2;
    add(g, new THREE.CylinderGeometry(r * 0.04, r * 0.04, width * 0.18, 6), hub, [Math.cos(a) * r * 0.37, Math.sin(a) * r * 0.37, width * 0.56], [Math.PI / 2, 0, 0]);
  }
  return g;
}

/** A lamp facing +x: chrome bezel around a glowing lens. colour: "#fff6dc" head, "#ff3b2f" tail, "#ffa31a" indicator. */
export function lamp({ w = 0.48, h = 0.26, colour = "#fff6dc" } = {}) {
  const g = new THREE.Group();
  add(g, shapes.rbox(0.08, h, w, Math.min(h, w) * 0.22), mat.chrome());
  add(g, shapes.rbox(0.04, h * 0.78, w * 0.84, Math.min(h, w) * 0.18), mat.emissive(colour, 1.6), [0.04, 0, 0]);
  return g;
}

/** A grille facing +x: chrome frame and dark slats across it. */
export function grille({ w = 1.1, h = 0.62, slats = 6 } = {}) {
  const g = new THREE.Group();
  add(g, shapes.rbox(0.06, h, w, 0.05), mat.chrome());
  const dark = mat.rubber("#15171a"), step = (h * 0.8) / slats;
  for (let i = 0; i < slats; i++) add(g, shapes.rbox(0.04, step * 0.55, w * 0.9, 0.01), dark, [0.03, -h * 0.4 + step * (i + 0.5), 0]);
  return g;
}

/** Thin dark seams on a body panel, so doors and hatches read. lines: [{ from: [x,y,z], to: [x,y,z] }] in the object's space. */
export function panelLines(object, lines, { width = 0.025, colour = "#15171a" } = {}) {
  const m = mat.rubber(colour);
  for (const { from, to } of lines) {
    const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to), len = a.distanceTo(b);
    const seam = add(object, new THREE.BoxGeometry(width, width, len), m, [(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2]);
    seam.lookAt(object.localToWorld(b.clone()));
  }
  return object;
}
