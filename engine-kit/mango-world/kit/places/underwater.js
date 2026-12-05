// Under the sea: the browser side of engine-kit/blender/kit/place_underwater.py. The water's fog, and what the kit draws
// itself from the shared rules: the deep sea's cable, the shallow sea's shafts of light.
import * as THREE from "three";
import { cablePoints, rayQuads } from "../place-rules.js";

const CABLE = 0.08;

export function underwater(scene, L, light, root) {
  scene.fog = new THREE.FogExp2(`#${L.fog[0]}`, L.fog[1]);
  if (light === "deep") {
    const line = new THREE.CatmullRomCurve3(cablePoints().map((p) => new THREE.Vector3(...p)));
    const cable = new THREE.Mesh(new THREE.TubeGeometry(line, 240, CABLE, 12, false), new THREE.MeshStandardMaterial({ color: "#2B2E33", roughness: 0.5 }));
    cable.castShadow = cable.receiveShadow = true;
    root.add(cable);
    return []; // what is left out of contact shading: nothing here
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
  return [rays]; // see-through: left out of contact shading and of the depth the blur reads
}
