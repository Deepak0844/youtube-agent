// Ready-made sets. Call one right after stage(); the subject stands at the origin, y=0 is the floor, the camera looks from +z.
// The app writes this file fresh before every job; never edit it in film/.
import { THREE, mat, shapes, add } from "./real.js";
/** A big set needs a big shadow volume: the stage sun only covers a small box by default. */
export const widen = (scene, r = 30) => { const sun = scene.children.find((c) => c.isDirectionalLight); if (!sun) return; Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.5, far: 160 }); sun.shadow.camera.updateProjectionMatrix(); sun.shadow.mapSize.set(4096, 4096); sun.shadow.needsUpdate = true; };
export const palettes = {
  warm: { wall: "#e9d8c4", floor: "#b98a5e", accent: "#d9542b", ink: "#2b2f3a", cyc: "#efe6da" },
  cool: { wall: "#dfe8ef", floor: "#8a9bab", accent: "#f08a24", ink: "#1f2a3a", cyc: "#e6edf3" },
  fresh: { wall: "#e7efe0", floor: "#9db98a", accent: "#e8553d", ink: "#26352b", cyc: "#eef4e8" },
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
  scene.background = new THREE.Color("#cfe2f3");
  widen(scene, 28);
}
/** Open ground under the real sky, with haze to the horizon. */
export function outdoor(scene, { palette = palettes.fresh } = {}) {
  const g = new THREE.Mesh(new THREE.CircleGeometry(200, 64), Object.assign(mat.stone([40, 40]), { color: new THREE.Color(palette.floor), roughness: 1 }));
  g.rotation.x = -Math.PI / 2; g.receiveShadow = true; scene.add(g);
  scene.fog = new THREE.Fog("#cfdde8", 25, 140);
  widen(scene, 40);
}
