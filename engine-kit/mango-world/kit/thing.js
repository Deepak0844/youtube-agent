// An object from the library (cast.Thing): placed, driven, opened, reached down, held, and poured from.
import * as THREE from "three";
import { holder } from "./models.js";
import { hex, needAble, needSpout, needStand, swingPoint } from "./maths.js";

const RAD = Math.PI / 180;
const HANDLE = [-22, 32]; // how far a followed handle turns, in degrees from where the hands expect it

/** Blender's axis in the model file's coordinates, which are Y up. */
const AXES = { x: [1, 0, 0], y: [0, 0, -1], z: [0, 1, 0] };
const inFile = ([x, y, z]) => [x, z, -y];

export class Thing {
  constructor(models, gltf, objects, name, { at = [0, 0, 0], turn = 0, scale = 1, colour = null } = {}) {
    if (colour !== null) hex(colour);
    const model = models.finish(gltf.scene.clone(true), colour);
    this.objects = objects;
    this.name = name;
    this.entry = objects[name];
    this.root = holder(model);
    this.at = at;
    this.turn = turn;
    this.scale = scale;
    this.wheels = [];
    this.moving = []; // {part, rest, long} of what opens or reaches
    model.traverse((o) => {
      if (o.name.startsWith("wheel") && !o.parent.name.startsWith("wheel")) this.wheels.push([o, o.rotation.x, o.position.y]);
      if (/^(open|reach)_/.test(o.name) && !/^(open|reach)_/.test(o.parent.name)) {
        const long = o.name.startsWith("reach_rod") ? -new THREE.Box3().setFromBufferAttribute(o.geometry.attributes.position).min.y : 0;
        this.moving.push({ part: o, rest: o.position.toArray(), long });
      }
    });
    this.set();
  }

  /** Turns the moving parts about their hinge; down: metres a drill's rod and bit go down. */
  swing(degrees, down = 0) {
    if (!this.moving.length) return;
    const { axis, hinge } = this.entry.swing;
    const turned = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...AXES[axis]), degrees * RAD);
    const about = new THREE.Vector3(...inFile(hinge));
    for (const { part, rest, long } of this.moving) {
      const low = part.name.startsWith("reach_bit") ? down : 0;
      part.position.set(rest[0], rest[1] - low, rest[2]).sub(about).applyQuaternion(turned).add(about);
      part.quaternion.copy(turned);
      if (long) part.scale.y = 1 + down / long; // its top stays at the drill's head and it grows down
    }
  }

  /** Turns a handle so that it goes through the hands at `point` (three's world coordinates). */
  follow(point) {
    const { hinge, rest } = this.entry.swing;
    this.root.updateWorldMatrix(true, false);
    const at = this.root.worldToLocal(point.clone());
    const angle = Math.atan2(at.z - hinge[2], at.y - hinge[1]) / RAD;
    this.swing(Math.max(HANDLE[0], Math.min(HANDLE[1], angle - rest)));
  }

  /** Where to set a drill (at) so that its rod comes down at (x, y) with this turn. Call it in build. */
  over(x, y, turn = 90) {
    needAble(this.objects, this.name, "reach");
    this.set({ at: [0, 0, 0], turn, open: 1, reach: 0 });
    this.root.updateWorldMatrix(true, true);
    const bit = this.moving.find(({ part }) => part.name.startsWith("reach_bit")).part;
    const centre = new THREE.Box3().setFromObject(bit).getCenter(new THREE.Vector3()); // three's: Blender's (x, -z, y)
    return [x - centre.x, y + centre.z, 0];
  }

  /** Where water comes out, for kit.pour: a point, for things the catalogue gives a spout. */
  spout() {
    needSpout(this.objects, this.name);
    return this.placed(this.entry.spout);
  }

  /** Where a cut-open engine goes (kit.engine's at), for things the catalogue gives a stand: a point. */
  stand() {
    needStand(this.objects, this.name);
    return this.placed(this.entry.stand);
  }

  /** A point of the thing's own model in the world: turned and scaled with it. */
  placed(point) {
    const [x, y, z] = point.map((v) => v * this.scale);
    const a = this.root.rotation.z;
    const p = this.root.position;
    return [p.x + x * Math.cos(a) - y * Math.sin(a), p.y + x * Math.sin(a) + y * Math.cos(a), p.z + z];
  }

  /** rolled: metres driven, turns the wheels. open: 0 to 1, a house's front or a drill's mast. reach: metres, a drill's rod. */
  set({ at, turn, rolled = 0, show = true, open = null, reach = null } = {}) {
    if (open !== null) needAble(this.objects, this.name, "open");
    if (reach !== null) needAble(this.objects, this.name, "reach");
    if (this.entry.swing) {
      const { closed, open: wide } = this.entry.swing;
      this.swing(closed + (wide - closed) * Math.max(0, Math.min(1, open ?? 0)), Math.max(0, reach ?? 0));
    }
    this.root.position.set(...(at ?? this.at));
    this.root.rotation.set(0, 0, (turn ?? this.turn) * RAD); // all three: somebody may have been holding it
    this.root.scale.setScalar(this.scale);
    for (const [wheel, rest, radius] of this.wheels) wheel.rotation.x = rest + rolled / Math.max(radius * this.scale, 0.01);
    this.root.visible = show;
  }
}
