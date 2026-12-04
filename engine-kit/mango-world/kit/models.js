// Loads model files and gives their meshes the materials a film asks for: painted, lit at night, wet, and surfaced.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { dress } from "./surfaces.js";

const GLOWS = { glass: ["#FFC877", 0.42], lamp: ["#FFF0C8", 1.6], headlight: ["#FFF0C8", 1.6] };

export class Models {
  constructor() {
    this.loader = new GLTFLoader();
    this.loaded = new Map();
    this.materials = new Map();
    this.surfaces = {};
    this.glow = 0;
    this.wet = false;
  }

  load(url) {
    if (!this.loaded.has(url)) this.loaded.set(url, this.loader.loadAsync(url));
    return this.loaded.get(url);
  }

  /** One material for each source and colour; the loaded one is never changed. */
  material(source, paint) {
    const key = `${source.uuid}|${paint ?? ""}|${this.glow}|${this.wet}`;
    if (!this.materials.has(key)) {
      const m = source.clone();
      if (paint && m.name.startsWith("main")) m.color.set(`#${paint}`);
      const lit = GLOWS[m.name.split(".")[0]];
      if (lit && this.glow > 0) {
        m.emissive.set(lit[0]);
        m.emissiveIntensity = this.glow * lit[1];
      }
      if (this.wet && m.name.split(".")[0] === "road_asphalt") m.roughness = 0.22;
      this.materials.set(key, dress(m, this.surfaces));
    }
    return this.materials.get(key);
  }

  /** Gives every mesh under `object` its material, and shadows. `object` must be a copy. */
  finish(object, paint) {
    object.traverse((o) => {
      if (!o.isMesh) return;
      o.userData.source ??= o.material;
      o.material = this.material(o.userData.source, paint);
      o.castShadow = o.receiveShadow = true;
      if (o.isSkinnedMesh) o.frustumCulled = false;
    });
    return object;
  }
}

/** A group that stands in Blender's coordinates and holds a loaded model (which is Y up). */
export function holder(model) {
  const turn = new THREE.Group();
  turn.rotation.x = Math.PI / 2;
  turn.add(model);
  const root = new THREE.Group();
  root.add(turn);
  return root;
}
