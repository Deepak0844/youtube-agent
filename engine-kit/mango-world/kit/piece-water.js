// Home water, cut open, as engine-kit/blender/kit/piece_water.py: levels stretch the model's own water; what flows runs
// along the catalogue's paths.
import * as THREE from "three";
import { Piece, rule } from "./piece.js";
import { beads, pathLength, waterState } from "./piece-rules.js";

const STREAK = [0.012, 0.012, 0.07]; // a bright streak in moving water, long along the pipe
const ALONG = new THREE.Vector3(0, 0, 1);
const CORE = { rising: 0.026, down: 0.026, tap: 0.014, drain: 0.03 }; // the water inside each path

export class WaterHome extends Piece {
  constructor(kit, entry, gltf, x) {
    super(kit, "water-home", entry, gltf, [x, 0, 0], 1);
    const water = kit.mat("piece_water_core", "2F86C8", { rough: 0.1, alpha: 0.7 });
    const shine = kit.mat("piece_water_bead", "BFE8FF", { rough: 0.1, glow: 1.2 });
    this.paths = Object.fromEntries(Object.entries(entry.paths).map(([k, v]) => [k, v.map((p) => this.where(p))]));
    this.cores = {};
    this.beads = {};
    this.n = {};
    for (const [k, pts] of Object.entries(this.paths)) {
      this.cores[k] = kit.tube(`water_${k}`, pts, CORE[k], water);
      this.n[k] = Math.max(3, Math.round(pathLength(pts) / 0.3));
      this.beads[k] = Array.from({ length: this.n[k] }, () => kit.ball(`streak_${k}`, pts[0], STREAK, shine, { sub: 2 }));
    }
    this.extra = [...Object.values(this.cores), ...Object.values(this.beads).flat()];
    for (const o of this.extra) {
      o.castShadow = false;
      kit.soft.push(o);
    }
  }

  /** The whole piece at the moment t: levels 0 to 1, whether the pump is asked to run, how far the tap is open. */
  set(t, { sump = 0.8, tank = 0.5, pump = false, tap = 0, rising = null, falling = null, drain = null, mark = null, show = true } = {}) {
    const s = rule(waterState, { sump, tank, pump, tap, rising, falling, drain });
    this.began();
    this.show(show);
    const [lo, hi] = this.entry.values.tank;
    const rest = this.entry.parts.float[2];
    this.move("float", new THREE.Matrix4().makeTranslation(0, 0, lo + (hi - lo) * tank - rest));
    this.move("pump", s.pump ? new THREE.Matrix4().makeTranslation(0, 0, 0.004 * Math.sin(t * 70)) : new THREE.Matrix4());
    for (const [node, level] of [["sump-water", sump], ["tank-water", tank]]) {
      for (const o of this.named(node)) {
        Piece.put(o, this.rest.get(o).clone().multiply(new THREE.Matrix4().makeScale(1, Math.max(level, 1e-3), 1))); // the model's y is up
        o.visible = level > 0;
      }
    }
    const flows = { rising: s.rising, down: s.falling, tap: s.tap, drain: s.drain };
    for (const [k, amount] of Object.entries(flows)) {
      const on = show && amount > 0;
      this.cores[k].visible = on;
      beads(this.paths[k], t, amount, this.n[k]).forEach(([p, d], i) => {
        this.beads[k][i].position.set(...p);
        this.beads[k][i].quaternion.setFromUnitVectors(ALONG, new THREE.Vector3(...d));
        this.beads[k][i].visible = on;
      });
    }
    this.mark(mark);
    return s;
  }

  hide() {
    super.hide();
    for (const o of this.extra) o.visible = false;
  }
}
