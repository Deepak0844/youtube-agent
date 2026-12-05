// A petrol engine, cut open, one or four cylinders, as engine-kit/blender/kit/piece_engine.py. Everything follows the
// crank angle: pistons and rods on the crank, valves by the stroke, the spark, and the gas over each piston.
import * as THREE from "three";
import { FilmError } from "./maths.js";
import { Piece, rule } from "./piece.js";
import { ENGINE_OFFSETS, engineState, piston } from "./piece-rules.js";

const GAS = { intake: ["#9FD8F2", 0], compression: ["#5FA8E0", 0], power: ["#FF8A2A", 2], exhaust: ["#8C8C8C", 0] }; // colour, glow
const AXES = { y: new THREE.Vector3(0, 1, 0), x: new THREE.Vector3(1, 0, 0) };
const T = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);

export class Engine extends Piece {
  constructor(kit, cylinders, entry, gltf, at, scale) {
    if (cylinders !== 1 && cylinders !== 4) throw new FilmError("kit.engine has cylinders 1 or 4.");
    super(kit, `engine-${cylinders}`, entry, gltf, at, scale);
    this.n = cylinders;
    this.v = entry.values;
    this.gas = {};
    this.flash = {};
    const spark = kit.mat("piece_spark", "FFF1A8", { rough: 0.2, glow: 6 });
    for (let k = 1; k <= cylinders; k++) {
      const m = this.named(this.name_("gas", k))[0].material.clone(); // own colour for each cylinder's gas
      for (const o of this.named(this.name_("gas", k))) o.material = m;
      this.gas[k] = m;
      this.flash[k] = kit.ball(`spark_${k}`, this.where([this.v.cylinders[k - 1], this.v.y, this.v.head - 0.03]), 0.05 * scale, spark, { sub: 2 });
      this.flash[k].castShadow = false;
      kit.soft.push(this.flash[k]);
    }
  }

  name_(part, k) {
    return this.n === 1 ? part : `${part}-${k}`;
  }

  phase(angle, cylinder = 1) {
    return rule(engineState, angle, cylinder).phase;
  }

  /** The whole engine at crank angle `angle` in degrees (0: piston 1 at the top, intake starting). */
  set(t, { angle = 0, fuel = true, mark = null, show = true } = {}) {
    const { crank: r, rod: l, y: ys, middle: zc, axis } = this.v;
    const turn = AXES[axis];
    this.began();
    this.show(show);
    const [mx, my, mz] = this.entry.parts.crank;
    this.move("crank", T(mx, my, mz).multiply(new THREE.Matrix4().makeRotationAxis(turn, (angle * Math.PI) / 180)).multiply(T(-mx, -my, -mz)));
    for (let k = 1; k <= this.n; k++) {
      const x = this.v.cylinders[k - 1];
      const c = angle - ENGINE_OFFSETS[k];
      const a = (c * Math.PI) / 180;
      const pin = axis === "y" ? [x + r * Math.sin(a), ys, zc + r * Math.cos(a)] : [x, ys - r * Math.sin(a), zc + r * Math.cos(a)];
      const lean = Math.asin((-r * Math.sin(a)) / l);
      this.move(this.name_("connecting-rod", k), T(...pin).multiply(new THREE.Matrix4().makeRotationAxis(turn, lean)).multiply(T(-x, -ys, -(zc + r))));
      const high = zc + piston(c, r, l);
      this.move(this.name_("piston", k), T(0, 0, high - (zc + r + l)));
      const s = rule(engineState, angle, k);
      this.move(this.name_("intake-valve", k), T(0, 0, -this.v.valve * s.intake));
      this.move(this.name_("exhaust-valve", k), T(0, 0, -this.v.valve * s.exhaust));
      const crown = high + this.v.crown;
      const tall = Math.max(1e-3, this.v.head - crown);
      this.move(this.name_("gas", k), T(x, ys, crown).multiply(new THREE.Matrix4().makeScale(1, 1, tall)).multiply(T(-x, -ys, 0)));
      for (const o of this.named(this.name_("gas", k))) o.visible = fuel;
      const [colour, glow] = GAS[s.phase];
      this.gas[k].color.set(colour);
      this.gas[k].emissive = new THREE.Color(colour);
      this.gas[k].emissiveIntensity = glow;
      const flash = fuel ? s.spark : 0;
      this.flash[k].visible = show && flash > 0;
      this.flash[k].scale.setScalar(Math.max(flash, 1e-3) * 0.05 * this.scale);
    }
    this.mark(mark);
  }

  hide() {
    super.hide();
    for (const o of Object.values(this.flash)) o.visible = false;
  }
}
