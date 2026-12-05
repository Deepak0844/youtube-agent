// An animal from the library (blender/kit/animal.py), placed and driven like a person. Its movements and moods are
// read from its own file. Bones keep the model file's axes (Y up), so the head turns are worked out in those.
import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { holder } from "./models.js";
import { FADE, FilmError, along, facing, pick, seedOf } from "./maths.js";
import { animalActing, animalCheck, riseCheck, animalEye, animalFrame, animalGoing, animalLook, animalMoves, runShare } from "./animal-rules.js";

const RAD = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const SIDE = new THREE.Vector3(1, 0, 0);
const LOOPS = new Set(["stand", "walk", "run", "eat"]); // the others ("rest") go down once and stay
// bones a mood takes over; its neck and tail turns are added to the movement's (a tucked or raised tail stays). three
// takes the dots out of names.
const moodOnly = (bone) => /^(ear|eye)/.test(bone);
const moodAdds = (bone) => bone === "neck" || bone.startsWith("tail");
const painted = new Map(); // one material for each source and coat colour

function blend(a, b, w) {
  const out = {};
  for (const bone of Object.keys({ ...a, ...b })) {
    const x = a[bone] ?? b[bone];
    const y = b[bone] ?? a[bone];
    out[bone] = [x[0].clone().slerp(y[0], w), x[1].clone().lerp(y[1], w)];
  }
  return out;
}

export class Animal {
  constructor(models, gltf, entry, moves, catalog, name, { coat = null, at = [0, 0, 0], turn = 0, scale = 1 } = {}) {
    const colours = coat === null ? Object.values(entry.coats)[0] : entry.coats[pick("coat", coat, Object.keys(entry.coats))];
    this.catalog = catalog;
    this.entry = entry;
    this.moves = moves;
    const model = clone(gltf.scene);
    model.updateMatrixWorld(true);
    this.bones = new Map();
    model.traverse((o) => {
      if (o.isBone) this.bones.set(o.name, { bone: o, q: o.quaternion.clone(), p: o.position.clone(), s: o.scale.clone(), frame: o.getWorldQuaternion(new THREE.Quaternion()) });
    });
    this.headZ = this.bones.get("head").bone.getWorldPosition(new THREE.Vector3()).y;
    models.finish(model, null);
    model.traverse((o) => {
      if (!o.isMesh) return;
      const base = o.material.name.split(".")[0];
      if (base !== "coat" && base !== "patch") return;
      const hex = colours[base === "patch" ? 1 : 0];
      const key = `${o.material.uuid}|${hex}`;
      if (!painted.has(key)) {
        const m = o.material.clone();
        m.color.set(`#${hex}`);
        painted.set(key, m);
      }
      o.material = painted.get(key);
    });
    this.root = holder(model);
    this.at = at;
    this.turn = turn;
    this.scale = scale;
    this.seed = seedOf(name);
    this.set(0);
  }

  rest(bone) {
    const b = this.bones.get(bone);
    return [b.q, b.p];
  }

  pose(clipName, loops, { seconds = null, metres = null, stride = null }) {
    const clip = this.moves[clipName];
    const t = animalFrame(clip.frames, loops, seconds, metres, stride) / 24;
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

  acting(moves, t) {
    const parts = animalActing(moves, t).map(([move, seconds, weight]) => [this.pose(move, LOOPS.has(move), { seconds }), weight]);
    return parts.length === 1 ? parts[0][0] : blend(parts[0][0], parts[1][0], parts[1][1]);
  }

  /**
   * The animal at the moment t. path: [[seconds, [x, y, z]], ...] for the whole film; it walks or runs between the places
   * and faces the way it goes. moves: [[seconds, "eat"], ...] for the whole film. mood: how its ears, tail, eyes and
   * neck go.
   */
  set(t, { at, turn, path, moves, mood = "calm", look, show = true } = {}) {
    try {
      animalCheck(path ?? null, look ?? null);
      if (path) riseCheck(moves, path);
    } catch (e) {
      throw new FilmError(e.message);
    }
    const list = animalMoves(moves);
    for (const [, m] of list) pick("animal move", m, this.catalog.animalMoves);
    pick("animal mood", mood, this.catalog.animalMoods);
    const restTurn = turn ?? this.turn;
    let place = at ?? this.at;
    let heading = restTurn;
    let pose = this.acting(list, t);
    if (path) {
      const [spot, metres] = along(path, t);
      place = spot;
      const way = animalGoing(path, t);
      if (way > 0) pose = blend(pose, this.legs(path, t, metres), way);
      heading = facing(path, t, restTurn);
    }
    const feel = this.pose(`mood-${mood}`, true, { seconds: t });
    for (const [bone, v] of Object.entries(feel)) {
      if (moodOnly(bone)) pose[bone] = v;
      // three's bone turns hold the rest turn too: mood × rest⁻¹ × movement adds the mood's own turn once
      else if (moodAdds(bone) && pose[bone]) pose[bone] = [v[0].clone().multiply(this.bones.get(bone).q.clone().invert()).multiply(pose[bone][0]), pose[bone][1]];
    }
    this.root.position.set(...place);
    this.root.scale.setScalar(this.scale);
    this.root.rotation.z = heading * RAD;
    for (const [name, b] of this.bones) {
      const [q, p] = pose[name] ?? this.rest(name);
      b.bone.quaternion.copy(q);
      b.bone.position.copy(p);
    }
    if (look) this.lookAt(animalLook(look, place, heading, this.scale, this.headZ));
    const high = animalEye(t, this.seed, mood);
    for (const [name, b] of this.bones) {
      if (!name.startsWith("eye")) continue;
      const up = UP.clone().applyQuaternion(b.frame.clone().invert());
      b.bone.scale.set(...["x", "y", "z"].map((k) => b.s[k] * (1 + (high - 1) * Math.min(1, Math.abs(up[k])))));
    }
    this.root.visible = show;
  }

  /** Walk or run by metres along the path; a change of pace blends over FADE. */
  legs(path, t, metres) {
    const speeds = [0, 1, 2, 3, 4].map((k) => along(path, t - FADE + (FADE * k) / 4)[2]);
    const share = this.moves.run ? runShare(speeds, this.entry.runFrom, this.scale) : 0;
    const leg = (g) => this.pose(g, true, { metres: metres / this.scale, stride: this.entry.stride[g] });
    if (share <= 0) return leg("walk");
    return share >= 1 ? leg("run") : blend(leg("walk"), leg("run"), share);
  }

  /** Turns the neck, then the head, towards a point. */
  lookAt([side, up]) {
    for (const [name, part] of [["neck", 0.4], ["head", 0.6]]) {
      const b = this.bones.get(name);
      const world = new THREE.Quaternion().setFromAxisAngle(UP, side * part * RAD).multiply(new THREE.Quaternion().setFromAxisAngle(SIDE, -up * part * RAD));
      const turn = b.frame.clone().invert().multiply(world).multiply(b.frame);
      b.bone.quaternion.premultiply(b.q.clone().multiply(turn).multiply(b.q.clone().invert()));
    }
  }

  /** Where its head is now, in the frame group's (Blender's) coordinates, and how big. */
  head(frame) {
    const at = frame.worldToLocal(this.bones.get("head").bone.getWorldPosition(new THREE.Vector3()));
    return { at: [at.x, at.y, at.z], size: this.entry.headSize * this.scale };
  }
}
