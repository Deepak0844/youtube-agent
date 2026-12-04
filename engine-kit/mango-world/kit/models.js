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
  }

  load(url) {
    if (!this.loaded.has(url)) this.loaded.set(url, this.loader.loadAsync(url));
    return this.loaded.get(url);
  }

  /**
   * One material for each source and colour; the loaded one is never changed. over: how a place's own material differs
   * from the sunny one in this light ({rough, glow, shine}).
   */
  material(source, paint, glow = 0, over = null) {
    const key = `${source.uuid}|${paint ?? ""}|${glow}|${over ? JSON.stringify(over) : ""}`;
    if (!this.materials.has(key)) {
      const m = source.clone();
      if (paint && m.name.startsWith("main")) m.color.set(`#${paint}`);
      const lit = GLOWS[m.name.split(".")[0]];
      if (lit && glow > 0) {
        m.emissive.set(lit[0]);
        m.emissiveIntensity = glow * lit[1];
      }
      if (over) {
        m.roughness = over.rough;
        m.emissive.setRGB(...over.shine);
        m.emissiveIntensity = over.glow;
      }
      // the walls of a hole and the cut face lie exactly where the top strip of ground does: the strip must win
      if (/^(hole|ground)_/.test(m.name)) Object.assign(m, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 });
      this.materials.set(key, dress(m, this.surfaces));
    }
    return this.materials.get(key);
  }

  /**
   * Gives every mesh under `object` its material, and shadows. `object` must be a copy. glow: how much its windows and
   * lamps shine; only what is part of a place does, as in the Blender kit. over: material name -> what this light changes.
   */
  finish(object, paint, glow = 0, over = {}) {
    object.traverse((o) => {
      if (!o.isMesh) return;
      o.userData.source ??= o.material;
      // the loader takes the dots out of object names but not out of material names
      o.material = this.material(o.userData.source, paint, glow, over[o.userData.source.name] ?? null);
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
