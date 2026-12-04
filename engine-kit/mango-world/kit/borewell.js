// A borewell cut open at the ground's front face, and what goes into it (engine-kit/blender/kit/borewell.py).
// Every part is held by something that can be seen and fits the hole. Everything is worked out from what update asks
// for, never from the last frame.
import * as THREE from "three";
import { colour } from "./ground.js";
import { Parts, checkBorewell, needDugWell, random, wellWater } from "./maths.js";

const HOIST = 2.4; // how high the pump's hoist stands
const STEP = 0.08; // the plug of undrilled ground is made of slices this tall
const SEE_THROUGH = 0.55; // how solid water in a hole looks: less than 1, or it reads as a blue block
const ROUND_PUMP = 0.16; // as SEE_THROUGH, for water with a pump standing in it
const DAMP = 0.34; // how much the ground below the water level is darkened: its sand and stones stay in view
const BELOW = 30;
const HALF_TURN = [Math.PI / 2, 0, 0];

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

export class Borewell {
  /** place: the kit's last place. pail: the bucket from the library. layers: the ones to draw. */
  constructor(kit, place, pail, { x, deep, width, layers, well }) {
    this.kit = kit;
    this.x = x;
    this.y = width / 2; // the middle of what stands in the hole
    this.deep = deep;
    this.width = width;
    const a = x - width / 2;
    const b = x + width / 2;
    [this.wide, this.dug] = well ?? [width, 0];
    const left = x - this.wide / 2;
    const right = x + this.wide / 2;
    this.edges = [left, a, b, right];
    if (well) {
      // one room shaped like the dug well with the narrow hole under it
      kit.ground(layers, [[left, a, -this.dug, 0], [a, b, -deep, 0], [b, right, -this.dug, 0]], { walls: false });
      this.walls(place);
    } else {
      kit.ground(layers, [[a, b, -deep, 0]]);
    }
    this.plug(place, layers);
    // the dug well's water and the narrow hole's, each of its own material: the narrow one thins round a pump
    const water = () => kit.mat("well_water", "1F6F9C", { rough: 0.06, alpha: SEE_THROUGH, glow: 0.03 });
    this.narrow = water();
    const shine = kit.mat("well_shine", "9FD8F2", { rough: 0.1, glow: 0.15 });
    // [the dug well's width, the narrow hole under it]: water and its surface line. Both start at the cut face, unlike
    // the Blender kit: set back, the narrow hole's floor shows under the water and it seems to float (owner, 2026-12-04).
    this.water = [[left, right, water()], [a, b, this.narrow]].map(([p, q, m]) =>
      kit.box("well_water", p + 0.01, q - 0.01, 0.03, place.info.ground.hole - 0.02, -1, 0, m, { bevel: 0 }),
    );
    this.top = [[left, right], [a, b]].map(([p, q]) => kit.box("well_surface", p + 0.01, q - 0.01, 0.02, 0.06, -0.012, 0.012, shine, { bevel: 0 }));
    this.buildDamp(place);
    [this.lining, this.mud] = well ? this.buildLining() : [[], []];
    this.at = [0, null];
    this.wet = null;
    this.wellNow = null;
    this.pumpAt = null; // how far below ground the bottom of a shown pump is
    this.casings = new Map();
    this.parts = new Parts();
    this.bucketParts = this.buildBucket(pail);
    this.pumpParts = this.buildPump();
    this.chipParts = this.buildChips();
    this.finish();
  }

  /** The ground not yet drilled: thin slices in the colour of the layer at that depth. */
  plug(place, layers) {
    const { info, root } = place;
    const tops = new Map(layers.map(([kind]) => [kind, colour(info.surfaces, `ground_${kind}`, info.ground.stones[kind][0], 0.95)]));
    // the same wavy line between layers as the ground draws
    const edge = (x, k) => (k === 0 ? 0 : 0.15 * Math.sin(x * 0.75 + k * 2.1) + 0.08 * Math.sin(x * 1.9 + k) + 0.04 * Math.sin(x * 4.3 + k * 1.7));
    const kindAt = (z, x) => {
      let depth = 0;
      for (const [k, [kind, thick]] of layers.entries()) {
        depth += thick;
        if (z > -depth + edge(x, k + 1)) return kind;
      }
      return layers.at(-1)[0];
    };
    const [left, a, b, right] = this.edges;
    this.slices = []; // [column, its top below ground, mesh]
    this.caps = []; // [column, mesh]
    const columns = [[1, a, b, this.deep], ...(this.dug ? [[0, left, a, this.dug], [2, b, right, this.dug]] : [])];
    const { name, colour: tint, rough } = info.ground.front;
    const earth = colour(info.surfaces, name, tint, rough);
    for (const [column, p, q, deep] of columns) {
      const n = Math.ceil((q - p) / 0.1); // strips narrow enough to follow the wavy lines between the layers
      const xs = Array.from({ length: n + 1 }, (_, j) => p + ((q - p) * j) / n);
      for (let i = 0; i < Math.ceil(deep / STEP); i++) {
        const hi = -i * STEP;
        const lo = -Math.min(deep, (i + 1) * STEP);
        const kinds = xs.slice(1).map((v, j) => kindAt((hi + lo) / 2, (xs[j] + v) / 2));
        const used = [...new Set(kinds)];
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.Float32BufferAttribute([lo, hi].flatMap((z) => xs.flatMap((x) => [x, -0.002, z])), 3));
        const index = [];
        kinds.forEach((kind, j) => {
          geometry.addGroup(index.length, 6, used.indexOf(kind));
          index.push(j, j + 1, n + 2 + j, j, n + 2 + j, n + 1 + j);
        });
        geometry.setIndex(index);
        geometry.computeVertexNormals();
        const slice = new THREE.Mesh(geometry, used.map((kind) => tops.get(kind)));
        slice.name = "plug";
        slice.receiveShadow = true;
        root.add(slice);
        this.slices.push([column, -hi, slice]);
      }
      this.caps.push([column, this.kit.box("well_cap_ground", p, q, 0, info.ground.hole, -0.12, 0.001, earth, { bevel: 0 })]);
    }
  }

  /** The inside of the dug well and the hole under it: the back, and a face along every edge but the mouth. */
  walls(place) {
    const [left, a, b, right] = this.edges;
    const deep = place.info.ground.hole;
    const { dug } = this;
    const outline = [[left, 0], [left, -dug], [a, -dug], [a, -this.deep], [b, -this.deep], [b, -dug], [right, -dug], [right, 0]];
    const n = outline.length;
    const points = [0, deep].flatMap((y) => outline.map(([x, z]) => [x, y, z]));
    // the back is not convex: the narrow hole's part and the dug well's part, each flat
    const back = [[1, 2, 5, 6], [1, 6, 7, 0], [2, 3, 4, 5]].map((f) => f.map((i) => n + i));
    const sides = Array.from({ length: n - 1 }, (_, i) => [i, i + 1, n + i + 1, n + i]);
    const material = colour(place.info.surfaces, "hole_soil", "4A372A", 0.95);
    material.side = THREE.DoubleSide;
    const walls = this.kit.mesh("hole", points, [...back, ...sides], material);
    place.root.add(walls);
    place.face.push(walls);
  }

  /** Stones down both sides of the dug well and along its mouth, and the mud at its bottom. */
  buildLining() {
    const rnd = random("lining");
    const { kit } = this;
    const stone = [kit.mat("lining_pale", "C9BFAE", { rough: 0.9 }), kit.mat("lining_dark", "A89C8B", { rough: 0.9 })];
    const [left, , , right] = this.edges;
    const lining = []; // [metres below ground, mesh]
    for (const [p, q] of [[left, left + 0.14], [right - 0.14, right]]) {
      for (let z = 0; z < this.dug - 0.01; ) {
        const tall = Math.min(rnd.uniform(0.17, 0.25), this.dug - z);
        lining.push([z, kit.box("well_stone", p, q, -0.01, 0.16, -z - tall + 0.012, -z, stone[lining.length % 2], { bevel: 0.02 })]);
        z += tall;
      }
      for (let i = 0; i < 3; i++) {
        // the rim at the mouth
        lining.push([0, kit.ball("well_rim", [(p + q) / 2 + (i - 1) * 0.13, 0.05 + 0.07 * i, 0.04], [0.1, 0.09, 0.06], stone[(i + 1) % 2], { sub: 2 })]);
      }
    }
    const wet = kit.mat("well_mud", "8A5A2C", { rough: 0.2 });
    const mud = Array.from({ length: 9 }, () =>
      kit.ball("well_mud", [rnd.uniform(left + 0.25, right - 0.25), rnd.uniform(0.15, 0.7), 0], [rnd.uniform(0.2, 0.34), 0.2, 0.1], wet, { sub: 2 }),
    );
    return [lining, mud];
  }

  /** The darkening below the water level, and its line: five spans across the cut, so neither runs over an open hole. */
  buildDamp(place) {
    const damp = this.kit.mat("damp_ground", "14222E", { rough: 0.9, alpha: DAMP });
    const line = this.kit.mat("water_level", "CDEFFB", { rough: 0.2, glow: 0.5 });
    this.floor = -(place.cut + BELOW);
    this.half = place.info.ground.half;
    this.damp = Array.from({ length: 5 }, () => this.kit.box("damp", -0.5, 0.5, -0.084, -0.08, -0.5, 0.5, damp, { bevel: 0 }));
    this.level = Array.from({ length: 5 }, () => this.kit.box("water_level", -0.5, 0.5, -0.095, -0.088, -0.012, 0.012, line, { bevel: 0 }));
    this.kit.soft.push(...this.damp); // a veil over the face: contact shading must read the face, not it
  }

  /** depth: metres drilled so far (0 is untouched ground). water: how far below ground the water stands, or null. */
  set(depth, { water = null } = {}) {
    this.at = [clamp(depth, 0, this.deep), water];
  }

  /**
   * The dug well at this moment (needs a well: [wide, deep]): depth metres dug, water how far below ground it stands,
   * mud 0 to 1 at the bottom, lined: false for a bare scoop in the ground.
   */
  well(depth, { water = null, mud = 0, lined = true } = {}) {
    needDugWell(this.dug);
    this.wellNow = [clamp(depth, 0, this.dug), water, clamp(mud), lined];
  }

  /** The water in the ground itself: below level metres the sand and stones are damp and darker, under a level line. */
  groundwater(level) {
    this.wet = Math.max(0, level);
  }

  /** Draws what set, well and groundwater asked for, once all of them are known, whatever their order. */
  lay() {
    const [depth, water] = this.at;
    const [dug, wellLevel, mud, lined] = this.wellNow ?? [0, null, 0, false];
    const opened = [dug, Math.max(depth, dug), dug]; // how far each column is open: left of the hole, the hole, right
    for (const [column, top, slice] of this.slices) slice.visible = !(top + STEP / 2 < opened[column]);
    for (const [column, cap] of this.caps) cap.visible = !(opened[column] > 0.02);
    const spans = wellWater({ depth, water, dug, wellLevel });
    // thin only round a pump that is in it, so that the pump and its glow stay clear
    this.narrow.opacity = spans[1] && this.pumpAt !== null && this.pumpAt > spans[1].top ? ROUND_PUMP : SEE_THROUGH;
    spans.forEach((span, i) => {
      const box = this.water[i];
      const line = this.top[i];
      box.visible = span !== null;
      line.visible = span !== null && span.surface !== null;
      if (!span) return;
      box.position.z = -(span.top + span.bottom) / 2;
      box.scale.z = span.bottom - span.top;
      if (line.visible) line.position.z = -span.surface;
    });
    for (const [z, stone] of this.lining) stone.visible = lined && dug > z + 0.05;
    this.mud.forEach((o, i) => {
      o.visible = mud > 0.02 && dug > 0.3;
      o.position.z = -dug;
      o.scale.z = Math.max(1e-4, 0.2 * mud * (0.6 + (0.4 * (i % 3)) / 2));
    });
    this.layDamp(depth, dug);
  }

  layDamp(depth, dug) {
    const [left, a, b, right] = this.edges;
    const half = this.half;
    const spans = [[-half, left, 0], [left, a, dug], [a, b, Math.max(depth, dug)], [b, right, dug], [right, half, 0]];
    spans.forEach(([p, q, openTo], i) => {
      const box = this.damp[i];
      const line = this.level[i];
      const level = this.wet;
      const top = level === null ? 0 : -Math.max(level, openTo);
      box.visible = level !== null && q - p >= 0.01;
      line.visible = box.visible && level >= openTo;
      if (!box.visible) return;
      box.position.set((p + q) / 2, box.position.y, (top + this.floor) / 2);
      box.scale.set(q - p, 1, top - this.floor);
      line.position.x = (p + q) / 2;
      line.position.z = top;
      line.scale.x = q - p;
    });
  }

  /** Run by the kit after every update: a part the film did not ask for at this moment is not there. */
  finish() {
    this.lay();
    this.wet = null; // asked for again on every frame, like the parts below
    this.wellNow = null;
    this.pumpAt = null;
    const all = new Map([["bucket", this.bucketParts.all], ["pump", this.pumpParts.all], ["chips", this.chipParts.all], ["head", this.headParts ?? []]]);
    for (const [key, casing] of this.casings) all.set(key, casing.all);
    this.parts.settle([...all.keys()], (key) => this.kit.visible(all.get(key), false));
  }

  /** Two legs and a beam with a pulley over the mouth: what a cable hangs from. */
  hoist(name, tall) {
    const { kit, x, y } = this;
    const wood = kit.mat(`${name}_wood`, "8A5A33", { rough: 0.8 });
    const half = this.width / 2 + 0.22;
    const parts = [-1, 1].map((s) => kit.box(`${name}_leg`, x + s * half - 0.05, x + s * half + 0.05, y - 0.05 + 0.2, y + 0.05 + 0.2, 0, tall, wood));
    parts.push(kit.box(`${name}_beam`, x - half - 0.09, x + half + 0.09, y - 0.05 + 0.2, y + 0.25, tall - 0.04, tall + 0.08, wood));
    parts.push(kit.cyl(`${name}_pulley`, [x, y + 0.05, tall - 0.1], 0.1, 0.05, kit.mat(`${name}_wheel`, "AEB9C2", { rough: 0.3, metal: 0.6 }), { rot: HALF_TURN }));
    return parts;
  }

  // ---------------- what goes in ----------------
  /** A pipe standing at the hole's middle, cut open towards the camera (half: false: whole). */
  shell(name, r, z0, z1, material, group, { half = true, thick = 0.03 } = {}) {
    const n = 24;
    const angles = Array.from({ length: n + 1 }, (_, i) => ((half ? 1 : 2) * Math.PI * i) / n);
    const rings = [[z0, r], [z1, r], [z1, r - thick], [z0, r - thick]];
    const points = rings.flatMap(([z, rad]) => angles.map((a) => [this.x + rad * Math.cos(a), this.y + rad * Math.sin(a), z]));
    const at = (ring, i) => (ring % 4) * (n + 1) + i;
    const faces = [];
    for (let j = 0; j < 4; j++) for (let i = 0; i < n; i++) faces.push([at(j, i), at(j, i + 1), at(j + 1, i + 1), at(j + 1, i)]);
    if (half) for (const i of [0, n]) faces.push([0, 1, 2, 3].map((j) => at(j, i))); // the two cut edges
    return this.kit.mesh(name, points, faces, material, { group });
  }

  /**
   * The cap that closes the casing's mouth, with the pipe coming out of it: what the pipe to the house starts from.
   * Returns that point.
   */
  head({ show = true } = {}) {
    if (!this.headParts) {
      const { kit, x, y, width } = this;
      const steel = kit.mat("wellhead", "8D9AA5", { rough: 0.4, metal: 0.5 });
      const rim = kit.mat("wellhead_rim", "56606A", { rough: 0.4, metal: 0.5 });
      this.headParts = [
        kit.cyl("head_flange", [x, y, 0.06], width * 0.52, 0.06, rim),
        kit.cyl("head_cap", [x, y, 0.13], width * 0.44, 0.09, steel),
        kit.cyl("head_stub", [x, y, 0.23], 0.065, 0.12, rim),
        ...[0, 1, 2, 3].map((i) => kit.ball("head_bolt", [x + width * 0.36 * Math.cos(i * 1.57 + 0.78), y + width * 0.36 * Math.sin(i * 1.57 + 0.78), 0.18], [0.03, 0.03, 0.025], rim)),
      ];
    }
    this.parts.use("head");
    this.kit.visible(this.headParts, show);
    return [this.x, this.y, 0.26];
  }

  /** The casing pipe, length metres, lowered on a cable from a hoist: amount 0 it hangs above the mouth, 1 it is in. */
  casing(length, { amount = 1, show = true } = {}) {
    const long = Math.round(clamp(length, 0.5, this.deep) * 100) / 100;
    const key = `casing_${long}`;
    if (!this.casings.has(key)) this.casings.set(key, this.buildCasing(long));
    const c = this.casings.get(key);
    this.parts.use(key);
    const a = clamp(amount);
    const end = (1 - a) * (long + 0.15); // its bottom starts at the mouth
    c.top.position.z = end;
    this.kit.setPts(c.cable, [[this.x, this.y + 0.05, end + 0.35], [this.x, this.y + 0.05, c.tall - 0.1]]);
    this.kit.visible(c.pipe, show);
    this.kit.visible([c.cable, ...c.slings, ...c.hoist], show && a < 0.999);
  }

  buildCasing(length) {
    const { kit } = this;
    const pipe = [];
    const top = kit.link(new THREE.Group());
    const r = this.width * 0.46;
    const grey = kit.mat("casing", "C3CDD4", { rough: 0.45 });
    const rim = kit.mat("casing_rim", "8D9AA5", { rough: 0.45 });
    this.shell("casing", r, -length, 0, grey, pipe);
    for (let z = 0; z >= -length + 0.05; z -= 0.9) this.shell("casing_collar", r + 0.025, z - 0.07, z, rim, pipe, { thick: 0.04 });
    const dark = kit.mat("cable", "2A2D31", { rough: 0.5 });
    const slings = [-1, 1].map((s) => kit.tube("casing_sling", [[this.x + s * (r - 0.02), this.y + 0.05, 0], [this.x, this.y + 0.05, 0.35]], 0.014, dark));
    for (const o of [...pipe, ...slings]) top.add(o);
    const tall = length + 0.75;
    const cable = kit.tube("casing_cable", [[this.x, this.y, 0.35], [this.x, this.y, tall]], 0.014, dark);
    const hoist = this.hoist("casing_hoist", tall);
    return { top, pipe, slings, cable, hoist, tall, all: [...pipe, ...slings, cable, ...hoist] };
  }

  /**
   * The submersible pump, its bottom depth metres down, hung on its riser pipe. running: impellers turn (give t).
   * flow: how far below ground the water in the riser reaches (null: empty; 0: at the mouth). valve: the one-way flap
   * shows, shut when not running. hot: 0 to 1, the motor glows red.
   */
  pump(depth, t = 0, { running = false, flow = null, valve = false, hot = 0, show = true } = {}) {
    const p = this.pumpParts;
    const { kit, x, y } = this;
    this.parts.use("pump");
    const down = clamp(depth, 0.2, this.deep - 0.05);
    const base = -down;
    this.pumpAt = show ? down : null;
    p.top.position.z = base;
    kit.visible(p.body, show);
    p.spin.forEach((wheel, i) => (wheel.rotation.z = running ? t * 14 + i : i));
    const neck = base + p.tall;
    const mouth = 0.18;
    const { r } = p;
    for (const [o, dx] of [[p.riserLeft, -r * 0.42], [p.riserRight, r * 0.42]]) {
      kit.setPts(o, [[x + dx, y, neck], [x + dx, y, Math.max(neck, mouth)]]);
      o.visible = show;
    }
    kit.setPts(p.cable, [[x + r * 0.95, y - 0.02, base + 0.35], [x + r * 0.95, y - 0.02, Math.max(neck, mouth)]]);
    p.cable.visible = show;
    const lowering = show && neck < 0.15; // until it is out of sight below ground, the hoist holds its pipe
    kit.setPts(p.hang, [[x, y + 0.05, mouth], [x, y + 0.05, HOIST - 0.1]]);
    kit.visible([p.hang, ...p.hoist], show && (neck > -1.5 || (lowering && down < this.deep * 0.9)));
    const up = flow === null ? null : -Math.max(0, flow);
    const filled = show && up !== null && up > neck + 0.02;
    p.column.visible = filled;
    if (filled) {
      p.column.position.set(x, y + 0.02, (neck + up) / 2);
      p.column.scale.z = up - neck;
    }
    p.bands.forEach((band, i) => {
      // lighter bands that travel up while it pumps
      const z = neck + ((((t * 1.6 + i * 0.7) % 4.9) + 4.9) % 4.9);
      band.position.set(x, y + 0.02, z);
      band.visible = filled && running && z < up - 0.05;
    });
    kit.visible(p.flap, show && valve);
    for (const o of p.flap) o.rotation.y = running ? -1.1 : 0;
    const red = clamp(hot);
    p.skin.color.setRGB(0.09 + 0.7 * red, 0.11 * (1 - red) + 0.03, 0.13 * (1 - red) + 0.01);
    p.skin.emissive.setRGB(1, 0.12, 0.02);
    p.skin.emissiveIntensity = 0.8 * red;
  }

  buildPump() {
    const { kit, x, y } = this;
    const r = this.width * 0.32;
    const steel = kit.mat("pump_steel", "AEB9C2", { rough: 0.3, metal: 0.6 });
    const motor = kit.mat("pump_motor", "56606A", { rough: 0.35, metal: 0.4 });
    const brass = kit.mat("pump_wheel", "F2A91F", { rough: 0.35, metal: 0.3 });
    const top = kit.link(new THREE.Group());
    const body = [];
    const wheels = [];
    const flap = [];
    const into = { group: body };
    kit.cyl("motor", [x, y, 0.27], r, 0.5, motor, into);
    for (const z of [0.03, 0.52]) kit.cyl("motor_ring", [x, y, z], r * 1.06, 0.06, steel, into);
    for (let a = 0; a < 5; a++) {
      // the strainer where water goes in
      const angle = Math.PI * (0.1 + 0.2 * a);
      kit.cyl("strainer", [x + r * 0.9 * Math.cos(angle), y + r * 0.9 * Math.sin(angle), 0.64], 0.018, 0.2, steel, into);
      kit.cyl("strainer", [x + r * 0.9 * Math.cos(angle), y - r * 0.9 * Math.sin(angle), 0.64], 0.012, 0.2, steel, into);
    }
    this.shell("pump_case", r, 0.74, 1.34, steel, body, { thick: 0.025 });
    kit.cyl("shaft", [x, y, 0.8], 0.025, 1.1, steel, into);
    for (let i = 0; i < 4; i++) {
      const wheel = kit.link(new THREE.Group());
      wheel.position.set(x, y, 0.82 + i * 0.14);
      const parts = [];
      kit.cyl("impeller_disc", [0, 0, 0], r * 0.82, 0.035, brass, { group: parts });
      for (let k = 0; k < 5; k++) {
        const a = (2 * Math.PI * k) / 5;
        const blade = kit.box("impeller_blade", -r * 0.34, r * 0.34, -0.012, 0.012, 0, 0.07, brass, { group: parts, bevel: 0 });
        blade.position.set(r * 0.42 * Math.cos(a), r * 0.42 * Math.sin(a), 0.045);
        blade.rotation.z = a + 0.7;
      }
      for (const o of parts) wheel.add(o);
      wheels.push(wheel);
      body.push(...parts);
      top.add(wheel);
    }
    kit.cyl("pump_head", [x, y, 1.39], r * 1.02, 0.1, steel, into);
    for (const o of body) if (o.parent === kit.world) top.add(o);
    const leaf = kit.box("valve_leaf", -r * 0.36, r * 0.36, -0.06, 0.06, -0.018, 0.018, kit.mat("valve_red", "E8472F", { rough: 0.4 }), { group: flap, bevel: 0 });
    leaf.position.set(x, y - 0.03, 1.52);
    top.add(leaf);
    const pipe = kit.mat("riser", "6F7C87", { rough: 0.3, metal: 0.5 });
    const line = [[x, y, 0], [x, y, 1]];
    const riserLeft = kit.tube("riser", line, 0.022, pipe);
    const riserRight = kit.tube("riser", line, 0.022, pipe);
    const column = kit.box("riser_water", -r * 0.34, r * 0.34, -0.03, 0.03, -0.5, 0.5, kit.mat("riser_water", "35B4F0", { rough: 0.15, glow: 0.25 }), { bevel: 0 });
    const light = kit.mat("riser_band", "A8E4FB", { rough: 0.2, glow: 0.35 });
    const bands = Array.from({ length: 7 }, () => kit.box("riser_band", -r * 0.34, r * 0.34, -0.034, -0.03, -0.09, 0.09, light, { bevel: 0 }));
    const cable = kit.tube("pump_cable", line, 0.012, kit.mat("pump_cable", "F2C62F", { rough: 0.5 }));
    const hang = kit.tube("pump_hang", line, 0.014, kit.mat("cable", "2A2D31", { rough: 0.5 }));
    for (const o of [riserLeft, riserRight, cable, hang]) o.frustumCulled = false; // they are drawn anew while they move
    const hoist = this.hoist("pump_hoist", HOIST);
    const all = [...body, ...flap, ...bands, riserLeft, riserRight, column, cable, hang, ...hoist];
    return { top, all, hoist, body, flap, riserLeft, riserRight, column, bands, cable, hang, skin: motor, tall: 1.44, r, spin: wheels };
  }

  /** A bucket on a rope over a pulley frame above the hole: down is how far below ground the bucket's base is. */
  bucket(down, { show = true } = {}) {
    const p = this.bucketParts;
    this.parts.use("bucket");
    const base = -clamp(down, -0.75, this.deep - 0.05);
    p.pail.set({ at: [this.x, this.y, base], show });
    this.kit.setPts(p.drop, [[this.x, this.y, 1.4], [this.x, this.y, base + 0.45 * p.pail.scale]]);
    p.drop.visible = show;
    this.kit.visible(p.frame, show);
  }

  buildBucket(pail) {
    const { kit, x, y } = this;
    const wood = kit.mat("frame_wood", "8A5A33", { rough: 0.8 });
    const half = this.wide / 2 + 0.22;
    const frame = [-1, 1].map((s) => kit.box("post", x + s * half - 0.05, x + s * half + 0.05, y - 0.05, y + 0.05, 0, 1.5, wood));
    frame.push(kit.box("beam", x - half - 0.09, x + half + 0.09, y - 0.05, y + 0.05, 1.46, 1.58, wood));
    frame.push(kit.cyl("pulley", [x, y - 0.07, 1.4], 0.1, 0.05, kit.mat("pulley", "AEB9C2", { rough: 0.3, metal: 0.6 }), { rot: HALF_TURN }));
    const rope = kit.mat("rope", "E4CF9A", { rough: 0.9 });
    const drop = kit.tube("rope_down", [[x, y, 0], [x, y, 1]], 0.014, rope);
    drop.frustumCulled = false;
    frame.push(kit.tube("rope_tied", [[x, y - 0.07, 1.5], [x + half, y - 0.07, 0.75]], 0.014, rope));
    return { frame, drop, pail, all: [...frame, drop, pail.root] };
  }

  /** Rock broken by the drill, blown up the hole to a heap at the mouth. depth: where the bit is now. */
  chips(t, depth, { on = true } = {}) {
    this.parts.use("chips");
    const { bits, heap } = this.chipParts;
    const down = clamp(depth, 0, this.deep);
    for (const [o, phase, side, across] of bits) {
      const u = (((t * 0.9 + phase) % 1) + 1) % 1;
      o.position.set(this.x + side * this.width * across * (0.75 + 0.2 * Math.sin(9 * u + phase * 7)), 0.01, -down * (1 - u));
      o.visible = on && down > 0.15;
    }
    const grow = clamp((down / this.deep) * 1.6);
    heap.forEach((o, i) => {
      o.visible = grow > 0.05;
      o.scale.set(...[0.17 - 0.04 * i, 0.12, 0.09 - 0.02 * i].map((s) => s * Math.max(0.05, grow)));
    });
  }

  buildChips() {
    const rnd = random("chips");
    const { kit } = this;
    const stone = [kit.mat("chip_dark", "5E5850", { rough: 0.95 }), kit.mat("chip_pale", "C9BFB0", { rough: 0.95 })];
    const broken = stone.map((m) => Object.assign(m.clone(), { flatShading: true })); // sharp, as broken rock is
    const bits = Array.from({ length: 40 }, (_, i) => [
      kit.ball("chip", [0, 0, 0], rnd.uniform(0.035, 0.065), broken[i % 2], { sub: 1 }),
      rnd.next(),
      rnd.choice([-1, 1]),
      rnd.uniform(0.28, 0.46),
    ]);
    const heap = [0, 1, 2].map((i) => kit.ball("heap", [this.x - this.width / 2 - 0.1 - 0.1 * i, 0.08, 0.02], [0.17 - 0.04 * i, 0.12, 0.09 - 0.02 * i], stone[1], { sub: 2 }));
    return { bits, heap, all: [...bits.map((b) => b[0]), ...heap] };
  }
}
