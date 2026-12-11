// Ready-made sets. Call one right after stage(); the subject stands at the origin, y=0 is the floor, the camera looks from +z.
// The app writes this file fresh before every job; never edit it in film/.
import { THREE, mat, shapes, add } from "./real.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
/** A big set needs a big shadow volume: the stage sun only covers a small box by default. */
export const widen = (scene, r = 30) => { const sun = scene.children.find((c) => c.isDirectionalLight); if (!sun) return; Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.5, far: 160 }); sun.shadow.camera.updateProjectionMatrix(); sun.shadow.mapSize.set(2048, 2048); sun.shadow.needsUpdate = true; };
export const palettes = {
  warm: { wall: "#e9d8c4", floor: "#b98a5e", accent: "#d9542b", ink: "#2b2f3a", cyc: "#efe6da" },
  cool: { wall: "#dfe8ef", floor: "#8a9bab", accent: "#f08a24", ink: "#1f2a3a", cyc: "#e6edf3" },
  fresh: { wall: "#e7efe0", floor: "#9db98a", accent: "#e8553d", ink: "#26352b", cyc: "#eef4e8" },
  /** Grey yard ground: roads, sites, towns, factories. Green (fresh) is for a park, field or farm only. */
  site: { wall: "#e4e1db", floor: "#a8a49c", accent: "#f08a24", ink: "#2b2f3a", cyc: "#e9e6e0" },
};
/** A curved studio backdrop: floor sweeping up into a wall, no seam. */
export function studio(scene, { palette = palettes.warm, floor = "wood" } = {}) {
  const pts = [], R = 6, wallZ = -14;
  pts.push([wallZ, 40]); for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI / 2; pts.push([wallZ + R - Math.cos(a) * R, R - Math.sin(a) * R + 0]); }
  pts.push([40, 0]); pts.push([40, -0.3]); for (let i = 12; i >= 0; i--) { const a = (i / 12) * Math.PI / 2; pts.push([wallZ + R - Math.cos(a) * (R + 0.3), R - Math.sin(a) * (R + 0.3) - 0.0]); }
  pts.push([wallZ - 0.3, 40]);
  const s = new THREE.Shape(); s.moveTo(...pts[0]); pts.slice(1).forEach((p) => s.lineTo(...p)); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 120, bevelEnabled: false }); g.rotateY(-Math.PI / 2); g.translate(60, 0, 0);
  const m = new THREE.MeshStandardMaterial({ color: palette.cyc, roughness: 0.9 });
  add(scene, g, m);
  if (floor === "wood") { const f = new THREE.Mesh(new THREE.PlaneGeometry(26, 26), mat.wood([5, 5])); f.rotation.x = -Math.PI / 2; f.position.set(0, 0.01, 2); f.receiveShadow = true; scene.add(f); }
  scene.fog = new THREE.Fog(palette.cyc, 30, 90);
  widen(scene, 22);
}
/** A room: floor, back wall with a window onto the real sky, a baseboard and a rug. */
export function room(scene, { palette = palettes.warm } = {}) {
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 40), mat.wood([10, 7]));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const W = 40, H = 22, wallZ = -9;
  const wall = new THREE.Shape(); wall.moveTo(-W / 2, 0); wall.lineTo(W / 2, 0); wall.lineTo(W / 2, H); wall.lineTo(-W / 2, H); wall.closePath();
  const hole = new THREE.Path(); const hx = 0, hy = 6, hw = 10, hh = 11; hole.moveTo(hx - hw / 2, hy); hole.lineTo(hx + hw / 2, hy); hole.lineTo(hx + hw / 2, hy + hh); hole.lineTo(hx - hw / 2, hy + hh); hole.closePath(); wall.holes.push(hole);
  const wm = new THREE.Mesh(new THREE.ExtrudeGeometry(wall, { depth: 0.6, bevelEnabled: false }), new THREE.MeshStandardMaterial({ color: palette.wall, roughness: 0.9 }));
  wm.position.z = wallZ; wm.castShadow = wm.receiveShadow = true; scene.add(wm);
  // frame around the window and a sill
  const fm = mat.plastic("#f6f2ec");
  for (const [w, h, x, y] of [[hw + 1.2, 0.6, hx, hy - 0.3], [hw + 1.2, 0.6, hx, hy + hh + 0.3], [0.6, hh, hx - hw / 2 - 0.3, hy + hh / 2], [0.6, hh, hx + hw / 2 + 0.3, hy + hh / 2]]) add(scene, shapes.rbox(w, h, 0.9, 0.12), fm, [x, y, wallZ + 0.4]);
  add(scene, shapes.rbox(hw + 2, 0.5, 1.8, 0.12), fm, [hx, hy - 0.8, wallZ + 0.9]);
  add(scene, shapes.rbox(W, 0.9, 0.3, 0.08), mat.plastic("#f6f2ec"), [0, 0.45, wallZ + 0.75]); // baseboard
  const rug = add(scene, shapes.rbox(14, 0.12, 9, 0.05), new THREE.MeshStandardMaterial({ color: palette.accent, roughness: 1 }), [0, 0.06, 1]);
  rug.castShadow = false;
  widen(scene, 28);
}
/** Open ground under the real sky, with haze to the horizon. */
export function outdoor(scene, { palette = palettes.fresh } = {}) {
  const g = new THREE.Mesh(new THREE.CircleGeometry(200, 64), Object.assign(mat.stone([40, 40]), { color: new THREE.Color(palette.floor), roughness: 1 }));
  g.rotation.x = -Math.PI / 2; g.receiveShadow = true; scene.add(g);
  scene.fog = new THREE.Fog("#cfdde8", 25, 140);
  widen(scene, 40);
}

// Things that belong to each place: `near` stand close round the subject (low, so they never hide it), `far` stand behind.
const PLACES = {
  site: { near: ["cone", "barrel", "rock", "shovel", "bucket", "cone", "rock"], far: ["house-b", "neem", "lorry", "workshop", "apartment", "light-pole"] },
  street: { near: ["cone", "sign-board", "bicycle", "motorbike", "light-pole", "bush"], far: ["shop", "house-a", "house-c", "car", "bus-stop", "neem", "apartment"] },
  farm: { near: ["crop-row", "rock", "bucket", "bush", "grass-patch", "hand-pump"], far: ["hut", "house-village", "neem", "coconut", "banana", "well", "palm-small"] },
  home: { near: ["bicycle", "pot", "bush", "bucket", "chair", "grass-patch"], far: ["house-a", "house-b", "house-c", "neem", "coconut", "car"] },
  factory: { near: ["barrel", "pipe", "cone", "water-tank", "barrel"], far: ["workshop", "lorry", "apartment", "light-pole", "water-tank"] },
};
/** The library rock is a boulder: round a subject it stands in as stones. */
const SCALE = { rock: 0.35 };
/** Low enough to stand between a camera and the subject without hiding it. */
const LOW = new Set(["cone", "rock", "bucket", "bush", "grass-patch", "pot", "crop-row", "barrel", "pipe"]);
const loaded = new Map();
const library = (name) => {
  if (!loaded.has(name)) loaded.set(name, new GLTFLoader().loadAsync(new URL(`./models/${name}.glb`, import.meta.url).href).then((g) => g.scene));
  return loaded.get(name);
};
/** The same numbers every render, so a frame drawn twice looks the same. */
const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

/**
 * Fills the ground round the subject with things that belong to the place, so no shot shows a bare floor.
 * `around`: the subject (an object) or the radius in metres kept clear round the origin. `clear`: more [x, z, radius] circles
 * kept empty (a pour, a road, the path of anything that moves). `at`: the place's centre when the subject is not at the origin.
 * `camera`: [x, z] of a shot's camera. Low things then also stand at the near left and right, so the bottom of that shot is not
 * bare floor; none stands on the line from the camera to the subject.
 * Call it after the subject is built, before window.READY. Returns the group it added.
 */
export async function surround(scene, { place = "site", around = 4, clear = [], at = [0, 0], seed = 7, count = 1, camera = null, wide = 0.21 } = {}) {
  const kinds = PLACES[place] ?? PLACES.site;
  let r0 = around;
  if (typeof around === "object") {
    const b = new THREE.Box3().setFromObject(around);
    r0 = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2 + 0.8;
    at = [(b.max.x + b.min.x) / 2, (b.max.z + b.min.z) / 2];
  }
  const group = new THREE.Group();
  const taken = clear.map(([x, z, r]) => [x, z, r]);
  const rand = rng(seed);
  const put = async (name, rMin, rMax, spot = null) => {
    const m = (await library(name)).clone(true);
    m.scale.setScalar(SCALE[name] ?? 1);
    const b = new THREE.Box3().setFromObject(m), size = b.getSize(new THREE.Vector3()), r = Math.max(size.x, size.z) / 2;
    for (let tries = 0; tries < 30; tries++) {
      const a = rand() * Math.PI * 2, d = rMin + rand() * (rMax - rMin);
      const [x, z] = spot ? spot(tries) : [at[0] + Math.sin(a) * d, at[1] + Math.cos(a) * d];
      if (taken.some(([tx, tz, tr]) => Math.hypot(tx - x, tz - z) < tr + r + 0.3)) continue;
      taken.push([x, z, r]);
      const o = new THREE.Group(); o.add(m); o.rotation.y = rand() * Math.PI * 2;
      o.position.set(x, 0, z); m.position.set(-(b.max.x + b.min.x) / 2, -b.min.y, -(b.max.z + b.min.z) / 2);
      o.traverse((c) => { if (c.isMesh) c.castShadow = c.receiveShadow = true; });
      group.add(o);
      return;
    }
  };
  for (let i = 0; i < Math.round(14 * count); i++) await put(kinds.near[i % kinds.near.length], r0 + 0.6, r0 + 6);
  for (let i = 0; i < Math.round(12 * count); i++) await put(kinds.far[i % kinds.far.length], r0 + 11, r0 + 30);
  if (camera) {
    // Between the camera and the subject, toward the picture's left and right edges (a tall picture is narrow: `wide` is
    // the tangent of half its width as seen from the camera), so they fill the bottom corners and never stand in front of it.
    const dx = at[0] - camera[0], dz = at[1] - camera[1], far = Math.hypot(dx, dz), low = kinds.near.filter((n) => LOW.has(n));
    const ux = dx / far, uz = dz / far;
    const spot = (i) => () => {
      const along = far * (0.3 + rand() * 0.4), side = (i % 2 ? 1 : -1) * along * wide * (0.55 + rand() * 0.4);
      return [camera[0] + ux * along - uz * side, camera[1] + uz * along + ux * side];
    };
    for (let i = 0; i < Math.round(6 * count) && far > r0 + 1; i++) await put(low[i % low.length], 0, 0, spot(i));
  }
  scene.add(group);
  return group;
}
