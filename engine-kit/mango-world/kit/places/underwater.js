// Under the sea: the browser side of engine-kit/blender/kit/place_underwater.py. The water's fog, and what the kit draws
// itself from the shared rules: the deep sea's cable, the shallow sea's shafts of light, the fish, the bubbles and the
// signal's light (Life).
import * as THREE from "three";
import { BUBBLES, FISH, bubbleAt, cablePoints, fishAt, pulseAt, rayQuads, shownCount } from "../place-rules.js";

const CABLE = 0.08;
const FISH_COLOURS = ["FF8A3D", "FFD23F", "3FA9F5", "F25F8C"];
const FISH_BODY = [0.16, 0.05, 0.08]; // half its length, width and height; it faces +x

/** The fish, the bubbles and, in the deep, the signal's light. Returns what is see-through and the mover. */
function life(root, deep, handle) {
  const body = new THREE.SphereGeometry(1, 16, 10);
  body.scale(...FISH_BODY);
  const tail = new THREE.ConeGeometry(0.08, 0.14, 8);
  tail.rotateZ(-Math.PI / 2); // its point at the body, its fan behind
  tail.scale(1, 0.25, 1);
  tail.translate(-0.21, 0, 0);
  const looks = FISH_COLOURS.map((c) => new THREE.MeshStandardMaterial({ color: `#${c}`, roughness: 0.45 }));
  const fish = Array.from({ length: FISH }, (_, i) => {
    const one = new THREE.Group();
    for (const shape of [body, tail]) {
      const part = new THREE.Mesh(shape, looks[i % looks.length]);
      part.castShadow = true;
      one.add(part);
    }
    root.add(one);
    return one;
  });
  const glass = new THREE.MeshStandardMaterial({ color: "#E8FBFF", roughness: 0.05, transparent: true, opacity: 0.55, depthWrite: false });
  const bubbles = Array.from({ length: BUBBLES }, (_, i) => {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.035 + 0.015 * (i % 3), 12, 8), glass);
    root.add(b);
    return b;
  });
  let pulse = null;
  if (deep) {
    pulse = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 10), new THREE.MeshBasicMaterial({ color: "#7FF7FF", toneMapped: false }));
    pulse.scale.set(2.5, 1, 1);
    root.add(pulse);
  }
  const at = (t) => {
    const s = handle.state;
    let shown = shownCount(s.fish, FISH);
    for (const [i, f] of fish.entries()) {
      const p = fishAt(t, i);
      const q = fishAt(t + 0.1, i);
      f.visible = i < shown;
      f.position.set(...p);
      f.rotation.z = Math.atan2(q[1] - p[1], q[0] - p[0]);
    }
    shown = shownCount(s.bubbles, BUBBLES);
    for (const [i, b] of bubbles.entries()) {
      b.visible = i < shown;
      b.position.set(...bubbleAt(t, i));
    }
    if (pulse) {
      pulse.visible = s.signal !== null && s.signal !== undefined;
      if (pulse.visible) pulse.position.set(...pulseAt(s.signal));
    }
  };
  return { soft: [...bubbles, ...(pulse ? [pulse] : [])], at };
}

export function underwater(scene, L, light, root, handle) {
  scene.fog = new THREE.FogExp2(`#${L.fog[0]}`, L.fog[1]);
  const sea = life(root, light === "deep", handle);
  if (light === "deep") {
    const line = new THREE.CatmullRomCurve3(cablePoints().map((p) => new THREE.Vector3(...p)));
    const cable = new THREE.Mesh(new THREE.TubeGeometry(line, 240, CABLE, 12, false), new THREE.MeshStandardMaterial({ color: "#2B2E33", roughness: 0.5 }));
    cable.castShadow = cable.receiveShadow = true;
    root.add(cable);
    return sea; // what is left out of contact shading: the bubbles and the light
  }
  const at = [];
  const colours = [];
  const index = [];
  for (const [i, q] of rayQuads().entries()) {
    for (const [k, p] of q.entries()) {
      at.push(...p);
      colours.push(0.875, 0.984, 1, k < 2 ? 0 : 0.12); // none at the seabed, most at the surface
    }
    index.push(4 * i, 4 * i + 1, 4 * i + 2, 4 * i, 4 * i + 2, 4 * i + 3);
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  shape.setAttribute("color", new THREE.Float32BufferAttribute(colours, 4));
  shape.setIndex(index);
  const rays = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  root.add(rays);
  return { soft: [rays, ...sea.soft], at: sea.at }; // see-through: left out of contact shading and of the depth the blur reads
}
