// Water held in rock (world.Cracks): one connected web of thin cracks on the cut face, filled from the bottom up.
import { random } from "./maths.js";

export class Cracks {
  constructor(kit, x0, x1, z0, z1, gap) {
    const rnd = random(`${x0.toFixed(2)} ${z0.toFixed(2)}`); // its own pattern for each place, so two never look copied
    this.z0 = z0;
    this.z1 = z1;
    this.wet = [];
    const rim = kit.mat("crack_rim", "262C35", { rough: 0.95 });
    const water = kit.mat("crack_water", "3A9FD0", { rough: 0.2, glow: 0.08 });
    const nx = Math.max(2, Math.round((x1 - x0) / gap) + 1);
    const nz = Math.max(2, Math.round((z1 - z0) / gap) + 1);
    const sx = (x1 - x0) / (nx - 1);
    const sz = (z1 - z0) / (nz - 1);
    const node = new Map();
    for (let i = 0; i < nx; i++) {
      for (let k = 0; k < nz; k++) node.set(`${i},${k}`, [x0 + i * sx + rnd.uniform(-0.38, 0.38) * sx, z0 + k * sz + rnd.uniform(-0.38, 0.38) * sz]);
    }

    /** A jagged line from a to b, thick in places and thin in others, with a dark edge round the water. */
    const crack = (a, b, r) => {
      const points = [a];
      const widths = [rnd.uniform(0.7, 1)];
      for (const f of [0.25, 0.5, 0.75]) {
        points.push([a[0] + (b[0] - a[0]) * f + rnd.uniform(-0.13, 0.13) * sx, a[1] + (b[1] - a[1]) * f + rnd.uniform(-0.13, 0.13) * sz]);
        widths.push(rnd.uniform(0.35, 1.5));
      }
      points.push(b);
      widths.push(rnd.uniform(0.7, 1));
      let line;
      for (const [name, y, thick, material] of [["crack_rim", 0, r * 1.7, rim], ["crack_water", -r * 1.3, r, water]]) {
        line = kit.tube(name, points.map(([x, z]) => [x, y, z]), widths.map((w) => w * thick), material);
      }
      this.wet.push([Math.max(...points.map((p) => p[1])), line]);
    };

    for (const [key, [x, z]] of node) {
      // every node joins one below it or beside it, so no piece of water hangs alone; some join a second
      const [i, k] = key.split(",").map(Number);
      const to = [[i + 1, k], [i, k + 1], [i + 1, k + 1], [i - 1, k + 1]].map(String).filter((j) => node.has(j));
      rnd.shuffle(to);
      const r = (rnd.uniform(0.012, 0.028) * Math.min(gap, 0.4)) / 0.4;
      for (const j of to.slice(0, rnd.next() < 0.3 ? 2 : 1)) crack([x, z], node.get(j), r);
      if (rnd.next() < 0.5) crack([x, z], [x + rnd.uniform(-0.6, 0.6) * sx, z + rnd.uniform(-0.6, 0.6) * sz], r * 0.5); // a short dead end, as rock breaks
      if (rnd.next() < 0.35) {
        // a pocket where cracks meet
        const wide = r * rnd.uniform(2, 3.5);
        const tall = r * rnd.uniform(1.2, 2);
        kit.ball("crack_rim", [x, 0, z], [wide * 1.35, r, tall * 1.45], rim);
        this.wet.push([z, kit.ball("crack_water", [x, -r * 1.3, z], [wide, r * 0.6, tall], water)]);
      }
    }
  }

  /** amount 0 to 1: the water stands this far up the rock. */
  set(t, { amount = 1 } = {}) {
    const level = this.z0 + (this.z1 - this.z0 + 0.5) * amount;
    for (const [top, o] of this.wet) o.visible = !(amount <= 0 || top > level);
  }
}
