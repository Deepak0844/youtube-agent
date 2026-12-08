// Optional starting point: a daytime sky, a sun with soft shadows, a ground block and a small city behind. Copy it into
// film/ and change anything, or write your own. Nothing random changes between frames: the numbers come from a seed.
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export function makeWorld({ width = innerWidth, height = innerHeight, seed = 11 } = {}) {
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const between = (a, b) => a + rnd() * (b - a);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(width, height);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment()).texture;
  scene.environmentIntensity = 0.45;
  scene.background = new THREE.Color("#a9cbee");
  scene.fog = new THREE.Fog("#c3d6ec", 45, 150);

  const sun = new THREE.DirectionalLight("#fff0d6", 2.2);
  sun.position.set(14, 22, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.normalBias = 0.05;
  Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, far: 120 });
  scene.add(sun, sun.target, new THREE.HemisphereLight("#cfe4ff", "#8a745c", 0.9));

  const material = (color, roughness = 0.75) => new THREE.MeshStandardMaterial({ color, roughness });
  const box = (w, h, d, m, x, y, z, parent = scene) => {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    o.castShadow = o.receiveShadow = true;
    o.position.set(x, y, z);
    parent.add(o);
    return o;
  };

  // a cut-away block of ground, with a street along the front
  box(100, 0.5, 67, material("#a7a49c", 0.9), 0, -0.25, -26.5);
  box(100, 3.6, 67, material("#8a5a36", 1), 0, -2.3, -26.5);
  box(100, 0.04, 2.2, material("#8f9093", 0.9), 0, 0.02, 5.5);
  for (let x = -49; x < 49; x += 2) box(0.9, 0.02, 0.08, material("#f4f2ec"), x, 0.05, 5.5);

  const walls = ["#e8e6e1", "#d6d9de", "#cdbfb2", "#e3d9c6"].map((c) => material(c, 0.7));
  const roofs = ["#c25b43", "#b9c0c8", "#d8d4cc"].map((c) => material(c));
  for (let i = 0; i < 260; i++) {
    const x = between(-45, 45), z = between(-62, -12), w = between(1.6, 3.4);
    const h = between(2, 5) + Math.max(0, -z - 18) * between(0, 0.22);
    box(w, h, w, walls[i % walls.length], x, h / 2, z);
    box(w * 1.04, 0.18, w * 1.04, roofs[i % roofs.length], x, h + 0.09, z);
  }

  const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 400);
  camera.position.set(0, 7, 20);
  camera.lookAt(0, 3, 0);
  return { THREE, renderer, scene, camera, sun, material, box };
}
