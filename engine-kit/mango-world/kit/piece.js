// A ready cut-open piece from the library, as engine-kit/blender/kit/piece.py: its model, its named parts and the
// catalogue's label points. One class per piece (piece-water.js, ...) moves the parts and draws what flows.
// A part is every mesh whose name starts with "<part>_". A part is moved by a matrix in the piece's own space (Blender's
// axes); point() carries the catalogue point by that same matrix.
import * as THREE from "three";
import { holder } from "./models.js";
import { FilmError } from "./maths.js";
import { known, placed, ready } from "./piece-rules.js";

/** Runs a pure rule; its Error becomes a film error. */
export function rule(fn, ...args) {
  try {
    return fn(...args);
  } catch (e) {
    throw new FilmError(e.message);
  }
}

const UP = new THREE.Matrix4().makeRotationX(Math.PI / 2); // the model's y-up axes to Blender's, as holder() turns them
const DOWN = UP.clone().invert();
const LIT = new THREE.Color(1, 0.75, 0.2);

export class Piece {
  constructor(kit, name, entry, gltf, at, scale) {
    Object.assign(this, { kit, name, entry, at, scale });
    const model = kit.models.finish(gltf.scene.clone(true), null);
    this.root = holder(model);
    this.root.position.set(...at);
    this.root.scale.setScalar(scale);
    kit.world.add(this.root);
    model.updateMatrixWorld(true);
    this.meshes = [];
    model.traverse((o) => {
      if (!o.isMesh) return;
      this.meshes.push(o);
      if (o.material.transparent) {
        o.castShadow = false; // see-through: no solid shadow inside
        kit.soft.push(o); // and no contact shading on what is behind it
      }
    });
    this.rest = new Map(this.meshes.map((o) => [o, o.matrix.clone()]));
    this.names = Object.keys(entry.parts);
    this.moved = {};
    this.lit = new Map();
    this.wasSet = false;
    this.drawn = false; // a frame has been drawn: from now on point() needs set() first
  }

  part(name) {
    rule(known, this.name, this.names, name);
    return this.named(name);
  }

  /** Every mesh of a part, or of a model node that is not a part (such as "tank-water"). */
  named(prefix) {
    return this.meshes.filter((o) => o.name.startsWith(`${prefix}_`));
  }

  /** Places a mesh by `local`, its own matrix in the model's axes. */
  static put(o, local) {
    local.decompose(o.position, o.quaternion, o.scale);
  }

  /** Places a part by a matrix in the piece's space (Blender's axes), from where it was built. */
  move(name, matrix) {
    this.moved[name] = matrix;
    for (const o of this.named(name)) Piece.put(o, DOWN.clone().multiply(matrix).multiply(UP).multiply(this.rest.get(o)));
  }

  point(name) {
    rule(known, this.name, this.names, name);
    rule(ready, this.name, this.wasSet, this.drawn);
    const p = new THREE.Vector3(...this.entry.parts[name]).applyMatrix4(this.moved[name] ?? new THREE.Matrix4());
    return placed(p.toArray(), this.at, this.scale);
  }

  /** A point of the piece's own space in the scene. */
  where(p) {
    return placed(p, this.at, this.scale);
  }

  show(on) {
    this.root.visible = on;
  }

  /** Lights one part (or none) with a glowing copy of its own material. */
  mark(name) {
    if (name !== null && name !== undefined) rule(known, this.name, this.names, name);
    for (const o of this.meshes) {
      o.userData.base ??= o.material;
      const base = o.userData.base;
      if (name && o.name.startsWith(`${name}_`)) {
        if (!this.lit.has(base)) {
          const m = base.clone();
          m.emissive = LIT.clone();
          m.emissiveIntensity = base.transparent ? 0.25 : 0.6; // a see-through part would turn milky
          this.lit.set(base, m);
        }
        o.material = this.lit.get(base);
      } else o.material = base;
    }
  }

  began() {
    this.wasSet = true;
  }

  /** At the end of each draw: a piece the film did not set this time is hidden. */
  finish() {
    if (!this.wasSet) this.hide();
    this.wasSet = false;
    this.drawn = true;
  }

  hide() {
    this.show(false);
  }
}
