// What a film adds round people and things (world.Dig, world.Pour, world.Smoke). Everything is worked out from t.
import * as THREE from "three";
import { elbows, lengths, partOf, random } from "./maths.js";

const RAD = Math.PI / 180;
const ROUND = 1.75; // seconds a scoop of the "dig" move

/**
 * The ground where somebody digs: a pit that opens, a heap that grows, and earth thrown with every scoop. at, turn and
 * scale are the digger's. heap ([x, y, z]): the digger stands inside an open hole, so no pit is drawn and the earth is
 * thrown up to that place.
 */
export class Dig {
  constructor(kit, at, turn, scale, heap = null) {
    const rnd = random("dig");
    this.scale = scale;
    const place = (x, y, z = 0) => {
      const c = Math.cos(turn * RAD);
      const s = Math.sin(turn * RAD);
      return new THREE.Vector3(at[0] + (x * c - y * s) * scale, at[1] + (x * s + y * c) * scale, at[2] + z * scale);
    };
    this.pit = place(0.12, -0.84);
    this.inHole = heap !== null;
    this.heap = heap ? new THREE.Vector3(...heap) : place(0.84, -0.36);
    this.scoop = place(0.1, -0.84, 0.12);
    const dark = kit.mat("pit_soil", "241710", { rough: 1 });
    const earth = kit.mat("dug_soil", "8A5A36", { rough: 1 });
    const lump = (name, r, material) =>
      kit.ball(name, [0, 0, 0], [r * rnd.uniform(0.8, 1.3), r * rnd.uniform(0.8, 1.3), r * rnd.uniform(0.55, 0.9)], material, { sub: 1 });
    this.mouth = kit.ball("pit", [this.pit.x, this.pit.y, this.pit.z + 0.004], [1, 1, 0.012], dark);
    this.rim = Array.from({ length: 18 }, (_, k) => [(k * Math.PI * 2) / 18 + rnd.uniform(-0.12, 0.12), rnd.uniform(0.9, 1.15), lump("pit_rim", 0.075 * scale, earth)]);
    this.mound = kit.ball("heap_core", this.heap.toArray(), [1, 1, 1], earth);
    const pile = Array.from({ length: 70 }, (_, k) => {
      // laid from the middle and bottom outwards, so the heap grows as it fills
      const r = Math.sqrt(k / 70) * 0.34;
      const a = rnd.uniform(0, Math.PI * 2);
      const o = lump("heap", rnd.uniform(0.07, 0.11) * scale, earth);
      const high = Math.max(0, 0.43 - r * 1.25) * rnd.uniform(0.75, 1) + 0.03;
      return [new THREE.Vector3(r * Math.cos(a), r * Math.sin(a), high).multiplyScalar(scale), o];
    });
    this.pile = rnd.shuffle(pile).sort((a, b) => a[0].z - b[0].z);
    this.sizes = this.pile.map(([, o]) => o.scale.clone());
    this.flying = Array.from({ length: 14 }, () => [
      new THREE.Vector3(rnd.uniform(-0.12, 0.12), rnd.uniform(-0.12, 0.12), rnd.uniform(-0.06, 0.1)),
      rnd.uniform(0, 0.07),
      lump("clod", rnd.uniform(0.03, 0.065) * scale, earth),
    ]);
    this.set(0);
  }

  /**
   * start and stop are the seconds of the "dig" move; after `scoops` scoops the pit is full size. depth: how far the
   * digger has gone below `at` (in a hole). before: seconds already dug in earlier turns, so that the heap keeps them.
   */
  set(t, { start = 0, stop = null, scoops = 6, depth = 0, before = 0, show = true } = {}) {
    const end = stop === null ? t : Math.min(t, stop);
    const done = Math.max(0, (before + Math.max(0, end - start)) / ROUND - 0.55); // earth lands a little after the blade lifts
    const part = Math.min(1, done / scoops);
    const wide = (0.16 + 0.26 * Math.sqrt(part)) * this.scale;
    this.mouth.scale.set(wide, wide * 0.8, 0.012);
    this.mouth.visible = show && done > 0 && !this.inHole;
    for (const [a, out, o] of this.rim) {
      o.position.set(this.pit.x + Math.cos(a) * wide * out, this.pit.y + Math.sin(a) * wide * 0.8 * out, this.pit.z + 0.025 * this.scale);
      o.visible = this.mouth.visible;
    }
    const big = this.inHole ? 1.5 : 1; // seen from further away than a pit beside somebody
    const grow = Math.sqrt(part) * this.scale * big;
    this.mound.scale.set(0.3 * grow, 0.3 * grow, 0.36 * grow);
    this.mound.visible = show && part > 0;
    this.pile.forEach(([offset, o], k) => {
      o.position.copy(this.heap).addScaledVector(offset, big);
      o.scale.copy(this.sizes[k]).multiplyScalar(big);
      o.visible = show && k < part * this.pile.length;
    });
    const u = ((((t - start) / ROUND) % 1) + 1) % 1;
    const busy = show && t >= start && (stop === null || t < stop);
    for (const [spread, late, o] of this.flying) {
      const k = (u - 0.56 - late) / 0.26;
      o.visible = busy && k >= 0 && k <= 1;
      if (!o.visible) continue;
      const from = this.scoop.clone().addScaledVector(spread, this.scale);
      from.z -= depth;
      const to = this.heap.clone().addScaledVector(spread, 2 * this.scale);
      o.position.copy(from).lerp(to, k);
      o.position.z += (0.35 + 0.75 * Math.sin(Math.PI * k)) * this.scale * (1 - k * k * 0.5);
      o.position.z += 0.8 * depth * Math.sin(Math.PI * k); // high enough to clear the rim
      o.rotation.set(7 * k + spread.x * 20, 5 * k, spread.y * 30);
    }
  }
}

/** A run of water pipe: one line with rounded elbows, and a collar at each end and each side of every elbow. */
export class Pipeline {
  constructor(kit, points, { radius = 0.05, colour = "2F7FC1", bend = 0.18 } = {}) {
    const { line, joints } = elbows(points, bend);
    const total = lengths(line).at(-1);
    this.kit = kit;
    this.line = line;
    this.count = Math.max(24, Math.min(400, Math.ceil(total / 0.03)));
    this.pipe = kit.tube("pipeline", partOf(line, 1, this.count), radius, kit.mat("pipeline", colour, { rough: 0.35 }));
    this.pipe.frustumCulled = false; // it is drawn anew while it grows
    const rim = kit.mat("pipe_collar", "C3CDD4", { rough: 0.4, metal: 0.3 });
    const at = lengths(line);
    this.collars = joints.map(([p, d]) => {
      const near = line.reduce((best, q, i) => (Math.hypot(...q.map((v, a) => v - p[a])) < Math.hypot(...line[best].map((v, a) => v - p[a])) ? i : best), 0);
      const ends = [-1, 1].map((s) => p.map((v, a) => v + s * d[a] * radius * 0.7));
      return [at[near] / total, kit.tube("pipe_collar", ends, radius * 1.4, rim)];
    });
    this.set(1);
  }

  /** amount 0 to 1: how much of the run is laid. */
  set(amount = 1, { show = true } = {}) {
    const on = show && amount > 0.001;
    this.pipe.visible = on;
    if (on) this.kit.setPts(this.pipe, partOf(this.line, amount, this.count));
    for (const [where, collar] of this.collars) collar.visible = on && where <= amount + 1e-6;
  }
}

/** Water falling from a spout: a stream, drops, and a splash that spreads where it lands. */
export class Pour {
  constructor(kit, at, floor, forward) {
    const rnd = random("pour");
    this.kit = kit;
    this.at = new THREE.Vector3(...at);
    this.floor = floor;
    this.out = new THREE.Vector3(forward[0], forward[1], 0).normalize().multiplyScalar(0.16);
    const water = kit.mat("pour_water", "7FCBEA", { rough: 0.08, glow: 0.12 });
    this.stream = kit.tube("pour", Array.from({ length: 10 }, () => [...at]), 0.028, water);
    this.stream.frustumCulled = false; // it is drawn anew while it runs
    this.drops = Array.from({ length: 18 }, () => [
      rnd.next(),
      rnd.uniform(0, Math.PI * 2),
      rnd.uniform(0.03, 0.11),
      kit.ball("drop", [...at], [0.016, 0.016, 0.022], water, { sub: 1 }),
    ]);
    this.pool = kit.ball("splash", [0, 0, 0], [1, 1, 0.012], water);
    this.set(0, { amount: 0 });
  }

  /** amount 0 to 1: how strongly it runs. */
  set(t, { amount = 1 } = {}) {
    const high = this.at.z - this.floor;
    const fall = (k) => this.at.clone().addScaledVector(this.out, k).add(new THREE.Vector3(0, 0, -high * k * k));
    const on = amount > 0.03;
    const points = [];
    const thick = [];
    for (let i = 0; i < 10; i++) {
      const k = i / 9;
      const w = 0.006 * Math.sin(t * 21 - k * 13);
      const p = fall(k);
      points.push([p.x + w, p.y - w, p.z]);
      thick.push(Math.max(0, 0.028 * amount * (1 - 0.45 * k) * (1 + 0.18 * Math.sin(t * 17 - k * 19))));
    }
    this.stream.userData.tube.radius = thick;
    this.kit.setPts(this.stream, points);
    this.stream.visible = this.pool.visible = on;
    const land = fall(1);
    for (const [phase, a, far, o] of this.drops) {
      const k = (((t * 2.2 + phase) % 1) + 1) % 1;
      o.position.set(land.x + Math.cos(a) * far * k, land.y + Math.sin(a) * far * k, land.z + 0.1 * Math.sin(Math.PI * k) * amount);
      o.visible = on;
    }
    this.pool.position.set(land.x, land.y, land.z + 0.005);
    const wide = 0.04 + 0.05 * amount * (1 + 0.08 * Math.sin(t * 9));
    this.pool.scale.set(wide, wide, 0.012);
  }
}

/** Soft puffs that rise and fade from a point. */
export class Smoke {
  constructor(kit, at, colour, size) {
    const rnd = random("smoke");
    this.from = at;
    this.size = size;
    this.puffs = Array.from({ length: 16 }, (_, i) => {
      const m = kit.mat("puff", colour, { rough: 1, alpha: 0.5 });
      m.side = THREE.FrontSide;
      const o = kit.ball("puff", [...at], 0.1, m, { sub: 3 });
      kit.soft.push(o); // no contact shading round something this thin
      return [o, m, i / 16, rnd.uniform(-1, 1), rnd.uniform(-1, 1)];
    });
    this.set(0);
  }

  set(t, { amount = 1 } = {}) {
    const s = this.size;
    for (const [o, material, start, a, b] of this.puffs) {
      const age = (((t * 0.42 + start) % 1) + 1) % 1;
      o.position.set(this.from[0] + s * (0.28 * a * age + 0.3 * age * age), this.from[1] + s * 0.15 * b * age, this.from[2] + s * 1.9 * age);
      o.scale.setScalar(s * (0.09 + 0.3 * age));
      material.opacity = 0.75 * amount * Math.min(1, age * 8) * (1 - age) ** 1.2;
      o.visible = amount > 0.01;
    }
  }
}
