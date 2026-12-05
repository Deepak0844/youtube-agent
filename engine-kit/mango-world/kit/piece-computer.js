// A computer, cut open, as engine-kit/blender/kit/piece_computer.py: a desktop with its side cover off, or a server
// that slides out of its rack and opens. The fan turns, data runs along the board's paths, the processor warms.
import * as THREE from "three";
import { Piece, rule } from "./piece.js";
import { atDistance, computerState, pathLength } from "./piece-rules.js";

const PACKET = [0.018, 0.018, 0.06]; // a bright packet of data on a board path
const ALONG = new THREE.Vector3(0, 0, 1);
// the cover's hinge, axis and degrees open; the fan's axle
const HINGE = { desktop: [[-0.65, 0, 0], new THREE.Vector3(0, 0, 1), -110], server: [[0, 0.95, 1.37], new THREE.Vector3(1, 0, 0), -100] };
const AXIS = { desktop: new THREE.Vector3(0, -1, 0), server: new THREE.Vector3(0, 0, 1) };

/** A turn of `degrees` about `axis` through `point`. */
function about(point, axis, degrees) {
  const p = new THREE.Vector3(...point);
  return new THREE.Matrix4().makeTranslation(p.x, p.y, p.z).multiply(new THREE.Matrix4().makeRotationAxis(axis, (degrees * Math.PI) / 180)).multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
}

export class Computer extends Piece {
  constructor(kit, form, entry, gltf, at, scale) {
    rule(computerState, { form });
    super(kit, form, entry, gltf, at, scale);
    this.form = form;
    this.hot = new Map();
    for (const o of [...this.named("processor"), ...this.named("cooler")]) {
      // own copies, so heat glows only here
      if (!this.hot.has(o.material)) this.hot.set(o.material, o.material.clone());
      o.material = this.hot.get(o.material);
    }
    const shine = kit.mat("piece_data", "7FE3FF", { rough: 0.2, glow: 2.5 });
    this.packets = Object.fromEntries(Object.keys(entry.paths).map((k) => [k, kit.ball(`data_${k}`, [0, 0, 0], PACKET, shine, { sub: 2 })]));
    for (const o of Object.values(this.packets)) {
      o.castShadow = false;
      kit.soft.push(o);
    }
  }

  /** The whole computer at the moment t. */
  set(t, { open = 0, power = false, spun = 0, data = null, heat = 0, out = 0, mark = null, show = true } = {}) {
    const s = rule(computerState, { form: this.form, open, power, spun, data, heat, out });
    this.began();
    this.show(show);
    const slide = new THREE.Matrix4().makeTranslation(0, -this.entry.values.out * s.out, 0);
    for (const name of this.names) this.move(name, slide.clone());
    const [hinge, axis, most] = HINGE[this.form];
    this.move("cover", slide.clone().multiply(about(hinge, axis, most * s.open)));
    this.move("fan", slide.clone().multiply(about(this.entry.parts.fan, AXIS[this.form], s.fan)));
    for (const m of this.hot.values()) {
      m.emissive = new THREE.Color(1, 0.35, 0.08);
      m.emissiveIntensity = 1.5 * s.heat;
    }
    for (const [k, o] of Object.entries(this.packets)) {
      const on = show && k in s.data;
      o.visible = on;
      if (!on) continue;
      const pts = this.entry.paths[k].map((p) => new THREE.Vector3(...p).applyMatrix4(slide).toArray());
      const gone = (((s.data[k] % 1) + 1) % 1) * pathLength(pts); // a negative number of loops runs backwards
      o.position.set(...this.where(atDistance(pts, gone)));
      const d = new THREE.Vector3(...atDistance(pts, gone + 0.01)).sub(new THREE.Vector3(...atDistance(pts, gone - 0.01))).normalize();
      o.quaternion.setFromUnitVectors(ALONG, d);
    }
    this.mark(mark);
    return s;
  }

  hide() {
    super.hide();
    for (const o of Object.values(this.packets)) o.visible = false;
  }
}
