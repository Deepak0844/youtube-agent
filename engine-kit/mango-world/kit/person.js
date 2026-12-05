// Somebody from the library (cast.Person). Movements are read from the hero's file and played on everybody: the rigs
// share their rest. Bones keep the model file's axes (Y up), so the head and eye turns are worked out in those.
import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { holder } from "./models.js";
import { FADE, IN_WATER, LOOPS, MOVE_FPS, RUN_FROM, STRIDE, actingAt, along, eyeHigh, facing, going, isUpper, lookAngles, needHeld, pick, seedOf } from "./maths.js";

const RAD = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const SIDE = new THREE.Vector3(1, 0, 0);
// The length Blender's importer gives a hand bone, which has no child: its parent's. The model file keeps no bone ends,
// and held things must sit where the Blender kit puts them.
const HAND_LONG = 0.225;

/** {move: {frames, bones: {bone: {q, p}}}} out of a loaded file's animations. */
export function readMoves(animations) {
  const moves = {};
  for (const clip of animations) {
    const bones = {};
    for (const track of clip.tracks) {
      const dot = track.name.lastIndexOf(".");
      const kind = track.name.slice(dot + 1);
      if (kind !== "quaternion" && kind !== "position") continue;
      (bones[track.name.slice(0, dot)] ??= {})[kind === "quaternion" ? "q" : "p"] = track.createInterpolant();
    }
    moves[clip.name] = { frames: Math.round(clip.duration * MOVE_FPS), bones };
  }
  return moves;
}

/** Between two poses {bone: [turn, place]}. */
function blend(a, b, w) {
  const out = {};
  for (const bone of Object.keys({ ...a, ...b })) {
    const x = a[bone] ?? b[bone];
    const y = b[bone] ?? a[bone];
    out[bone] = [x[0].clone().slerp(y[0], w), x[1].clone().lerp(y[1], w)];
  }
  return out;
}

export class Person {
  constructor(models, gltf, entry, moves, catalog, name, { outfit = "everyday", at = [0, 0, 0], turn = 0, scale = 1 } = {}) {
    pick("outfit", outfit, entry.outfits);
    this.catalog = catalog;
    this.moves = moves;
    const model = clone(gltf.scene);
    model.updateMatrixWorld(true);
    this.bones = new Map();
    model.traverse((o) => {
      if (o.isBone) this.bones.set(o.name, { bone: o, q: o.quaternion.clone(), p: o.position.clone(), s: o.scale.clone(), frame: o.getWorldQuaternion(new THREE.Quaternion()) });
    });
    this.faces = Object.fromEntries(catalog.moods.map((m) => [m, []]));
    const unworn = [];
    model.traverse((o) => {
      if (o.name.startsWith("outfit_") && !o.name.startsWith(`outfit_${outfit}_`)) unworn.push(o);
      else if (o.name.startsWith("mood_")) this.faces[o.name.split("_")[1]]?.push(o);
    });
    for (const o of unworn) o.removeFromParent();
    models.finish(model, null);
    this.root = holder(model);
    this.at = at;
    this.turn = turn;
    this.scale = scale * (entry.scale ?? 1); // a child is smaller
    this.seed = seedOf(name);
    this.set(0);
  }

  rest(bone) {
    const b = this.bones.get(bone);
    return [b.q, b.p];
  }

  pose(move, { seconds, metres }) {
    const clip = this.moves[move];
    const n = clip.frames;
    let f = metres === undefined ? Math.max(0, seconds) * MOVE_FPS : (metres / STRIDE[move]) * n;
    f = LOOPS.has(move) ? f % n : Math.min(f, n);
    const t = f / MOVE_FPS;
    const out = {};
    for (const [name, tracks] of Object.entries(clip.bones)) {
      const b = this.bones.get(name);
      if (!b) continue;
      out[name] = [
        tracks.q ? new THREE.Quaternion().fromArray(tracks.q.evaluate(t)).normalize() : b.q.clone(),
        tracks.p ? new THREE.Vector3().fromArray(tracks.p.evaluate(t)) : b.p.clone(),
      ];
    }
    return out;
  }

  /** The pose of the movement list alone. */
  acting(moves, t) {
    const parts = actingAt(moves, t).map((m) => [this.pose(m.move, { seconds: m.seconds }), m.weight]);
    return parts.length === 1 ? parts[0][0] : blend(parts[0][0], parts[1][0], parts[1][1]);
  }

  /**
   * The person at the moment t. path: [[seconds, [x, y, z]], ...] for the whole film; they walk or run between the
   * places and face the way they go. moves: [[seconds, "wave"], ...] for the whole film. While on their way the arms
   * do this and the legs walk.
   */
  set(t, { at, turn, path, moves, mood = "happy", look, show = true, hold = null } = {}) {
    if (hold) needHeld(hold.objects, hold.name);
    this.held = hold;
    const list = [...(moves ?? [[0, "stand"]])].sort((a, b) => a[0] - b[0]);
    for (const [, m] of list) pick("move", m, this.catalog.moves);
    pick("mood", mood, this.catalog.moods);
    const restTurn = turn ?? this.turn;
    let place = at ?? this.at;
    let heading = restTurn;
    let pose = this.acting(list, t);
    if (path) {
      const [spot, metres, speed] = along(path, t);
      place = spot;
      const way = going(path, t);
      const now = (list.filter(([a]) => a <= t).pop() ?? list[0])[1];
      if (way > 0 && !IN_WATER.has(now)) {
        const gait = speed > RUN_FROM || (speed === 0 && along(path, t - FADE)[2] > RUN_FROM) ? "run" : "walk";
        let legs = this.pose(gait, { metres: metres / this.scale });
        if (!["stand", "walk", "run"].includes(now)) {
          legs = Object.fromEntries(Object.entries(legs).map(([b, v]) => [b, isUpper(b) && pose[b] ? pose[b] : v]));
        }
        pose = blend(pose, legs, way);
      }
      heading = facing(path, t, restTurn);
    }
    this.root.position.set(...place);
    this.root.scale.setScalar(this.scale);
    this.root.rotation.z = heading * RAD;

    for (const [name, b] of this.bones) {
      const [q, p] = pose[name] ?? this.rest(name);
      b.bone.quaternion.copy(q);
      b.bone.position.copy(p);
    }
    if (look) this.lookAt(lookAngles(look, place, heading, this.scale));
    const high = eyeHigh(t, this.seed, mood);
    for (const [name, b] of this.bones) {
      if (!name.startsWith("eye")) continue;
      // taller or shorter along the person's upright, whichever way the bone's own axes lie
      const up = UP.clone().applyQuaternion(b.frame.clone().invert());
      b.bone.scale.set(...["x", "y", "z"].map((k) => b.s[k] * (1 + (high - 1) * Math.min(1, Math.abs(up[k])))));
    }
    this.root.visible = show;
    for (const [m, parts] of Object.entries(this.faces)) for (const o of parts) o.visible = m === mood;
  }

  /**
   * Puts what they hold into their hands. The kit calls it when everybody has been moved. frame: the group whose
   * coordinates are Blender's.
   */
  handOver(frame) {
    if (!this.held) return;
    const how = this.held.entry.held;
    const size = this.held.scale;
    const deep = ["tool", "pole", "handle"].includes(how) ? 0.45 : 0.75; // in the palm, or on the fingers
    const bone = (name) => this.bones.get(name).bone;
    const inWorld = Object.fromEntries(["L", "R"].map((s) => [s, bone(`hand${s}`).localToWorld(new THREE.Vector3(0, HAND_LONG * deep, 0))]));
    if (how === "handle") {
      // the thing stays where it stands; only its handle moves, with the hands
      this.held.follow(inWorld.L.add(inWorld.R).multiplyScalar(0.5));
      return;
    }
    const grip = this.held.entry.grip * size;
    const L = frame.worldToLocal(inWorld.L.clone());
    const R = frame.worldToLocal(inWorld.R.clone());
    const front = this.root.quaternion;
    const ahead = new THREE.Vector3(1, 0, 0).applyQuaternion(front);
    const turned = (x, y, z) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    let turn = front.clone();
    let place;
    if (how === "pole") {
      // along both hands: the right one near the top, the blade below the left one
      const up = R.clone().sub(L).normalize();
      const side = ahead.addScaledVector(up, -ahead.dot(up)).normalize();
      turn = turned(side, up.clone().cross(side), up);
      place = R.clone().addScaledVector(up, -grip);
    } else if (how === "tool") {
      // stands out of the right fist, across the forearm
      const along = R.clone().sub(frame.worldToLocal(bone("handR").getWorldPosition(new THREE.Vector3()))).normalize();
      const up = along.clone().cross(ahead).normalize();
      turn = turned(up.clone().cross(along).negate(), along.clone().negate(), up);
      place = R.clone().addScaledVector(up, -grip);
    } else if (how === "hang") {
      place = R.clone().add(new THREE.Vector3(0, 0, -grip)); // by its handle, from the right hand
    } else {
      place = L.add(R).multiplyScalar(0.5).add(new THREE.Vector3(0, 0, -grip)); // "arms": between both hands
    }
    this.held.root.position.copy(place);
    this.held.root.quaternion.copy(turn);
    this.held.root.scale.setScalar(size);
  }

  /** Turns the neck and head, then the eyes, towards a point. */
  lookAt({ side, up }) {
    for (const [name, part] of [["neck", 0.3], ["head", 0.45], ["eyeL", 0.16], ["eyeR", 0.16]]) {
      const b = this.bones.get(name);
      if (!b) continue;
      const world = new THREE.Quaternion().setFromAxisAngle(UP, side * part * RAD).multiply(new THREE.Quaternion().setFromAxisAngle(SIDE, -up * part * RAD));
      const turn = b.frame.clone().invert().multiply(world).multiply(b.frame);
      b.bone.quaternion.premultiply(b.q.clone().multiply(turn).multiply(b.q.clone().invert()));
    }
  }
}
