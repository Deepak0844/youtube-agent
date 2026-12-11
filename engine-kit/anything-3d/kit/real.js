// The kit (version 2): real detail in bright, clean light. A real sky and a soft sky fill, filmic tone mapping, glossy
// physical materials, rounded shapes, film light (contact shadows, close-up blur) and people that have no face.
// Import it as ./app/real.js. The app writes this file fresh before every job; never edit it in film/.
import * as THREE from "three";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
export { THREE };

const ASSETS = "./app/kit/assets/";
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export { V };

/** A texture from the kit. Colour maps are sRGB; normal maps are never, or they render dark. */
const loader = new THREE.TextureLoader();
const FILES = ["metal_d.jpg", "metal_n.jpg", "wood_d.jpg", "wood_n.jpg", "concrete_d.jpg", "concrete_n.jpg"];
const cache = new Map();
// Loaded while the module imports (top-level await), so mat.* works even in stage({ floor: mat.wood() }) arguments.
await Promise.all(FILES.map(async (f) => {
  try { cache.set(f, await loader.loadAsync(ASSETS + f)); } catch { throw new Error("kit asset missing: " + f); }
}));
function tex(file, rep = [1, 1], colour = true) {
  const base = cache.get(file);
  if (!base) throw new Error("kit textures are not loaded: import real.js before calling mat.*");
  const t = base.clone();
  t.needsUpdate = true;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rep[0], rep[1]);
  t.anisotropy = 8;
  if (colour) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The page's renderer, scene lit by the real sky, a soft sky fill, a sun, and a camera. bg is a colour or "sky". */
export async function stage({ bg = "sky", floor = null, cam, look = [0, 0, 0], fov = 30, exposure = 1.12, envIntensity = 1.15, sunI = 3.4, rot = 2.6 } = {}) {
  if (!cam) throw new Error("stage needs cam: [x, y, z]");
  const W = window.innerWidth || 1080;
  const H = window.innerHeight || 1920;
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(W, H);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.localClippingEnabled = true; // for cut-aways (action.js)
  renderer.toneMappingExposure = exposure;
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  let hdr;
  try { hdr = await new RGBELoader().loadAsync(ASSETS + "sky.hdr"); } catch { throw new Error("kit asset missing: sky.hdr"); }
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = hdr;
  scene.environmentIntensity = envIntensity;
  scene.environmentRotation = new THREE.Euler(0, rot, 0);
  if (bg === "sky") { scene.background = hdr; scene.backgroundRotation = new THREE.Euler(0.2, rot, 0); }
  else { scene.background = new THREE.Color(bg); scene.fog = new THREE.Fog(bg, 40, 120); }
  const sun = new THREE.DirectionalLight("#fff1dc", sunI);
  sun.position.set(-5, 8, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, far: 40 });
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight("#e8f4ff", "#e9d2ad", 0.55)); // no shadow is ever black
  const camera = new THREE.PerspectiveCamera(fov, W / H, 0.1, 300);
  camera.position.set(...cam);
  camera.lookAt(...look);
  if (floor) {
    const f = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), floor);
    f.rotation.x = -Math.PI / 2;
    f.receiveShadow = true;
    scene.add(f);
  }
  return { scene, camera, renderer };
}

export const mat = {
  steel: (c = "#c9ced6") => new THREE.MeshPhysicalMaterial({ color: c, metalness: 1, roughness: 0.28, clearcoat: 0.2 }),
  brushed: (c = "#d5d9df") => new THREE.MeshPhysicalMaterial({ color: c, metalness: 0.9, roughness: 0.38, map: tex("metal_d.jpg", [3, 3]), normalMap: tex("metal_n.jpg", [3, 3], false), normalScale: new THREE.Vector2(0.4, 0.4) }),
  plastic: (c) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.3 }),
  paint: (c) => new THREE.MeshPhysicalMaterial({ color: c, metalness: 0.25, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08 }),
  chrome: (c = "#eef1f4") => new THREE.MeshPhysicalMaterial({ color: c, metalness: 1, roughness: 0.12 }),
  rubber: (c = "#222428") => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 }),
  wood: (rep = [2, 2]) => new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.6, map: tex("wood_d.jpg", rep), normalMap: tex("wood_n.jpg", rep, false) }),
  stone: (rep = [4, 4]) => new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.85, map: tex("concrete_d.jpg", rep), normalMap: tex("concrete_n.jpg", rep, false) }),
  glass: (c = "#ffffff") => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.03, transmission: 1, thickness: 0.15, ior: 1.5, transparent: true }),
  wet: (c) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.12, sheen: 0.3 }),
  emissive: (c, i = 1.5) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: i }),
};

export const shapes = {
  rbox: (w, h, d, r = 0.05) => new RoundedBoxGeometry(w, h, d, 6, r),
  lathe: (pts, seg = 64) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg),
  tube: (pts, r = 0.05, seg = 80) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => V(...p))), seg, r, 24, false),
  extrude: (shape, depth, bevel = 0.02) => new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4, curveSegments: 32 }),
  /** One wing, root at the origin, span along +z, chord along x, thickness along y. Tapered and swept so it reads from any side. */
  airfoilWing(span, rootChord, tipChord, sweep, thickness = 0.12) {
    const s = new THREE.Shape();
    s.moveTo(0, 0); s.lineTo(sweep, span); s.lineTo(sweep + tipChord, span); s.lineTo(rootChord, 0); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: true, bevelSize: thickness * 0.4, bevelThickness: thickness * 0.4, bevelSegments: 4 });
    g.rotateX(-Math.PI / 2); // planform y becomes z (span), depth becomes y (thickness)
    g.rotateX(-0.04);        // a slight rise toward the tip, so the top surface always shows
    return g;
  },
};

export function add(parent, geometry, material, pos = [0, 0, 0], rot = [0, 0, 0]) {
  const o = new THREE.Mesh(geometry, material);
  o.position.set(...pos);
  o.rotation.set(...rot);
  o.castShadow = o.receiveShadow = true;
  parent.add(o);
  return o;
}

/** People without faces, never a close cartoon one. Heights are in scene units. */
export const people = {
  /** Two forearms and hands, palms up, for a close shot of doing something. */
  hands(skin = "#d9a888", sleeve = "#35527a") {
    const g = new THREE.Group();
    const skinM = mat.plastic(skin), sleeveM = mat.plastic(sleeve);
    for (const x of [-0.45, 0.45]) {
      add(g, shapes.rbox(0.5, 0.45, 1.6, 0.18), sleeveM, [x, 0, 0.8]);
      add(g, shapes.rbox(0.42, 0.18, 0.55, 0.08), skinM, [x, 0, -0.2]);
      for (let i = 0; i < 4; i++) add(g, new THREE.CapsuleGeometry(0.045, 0.3, 6, 12), skinM, [x - 0.15 + i * 0.1, 0, -0.65], [Math.PI / 2, 0, 0]);
    }
    return g;
  },
  /** A solid dark figure, flat colour, for a far or backlit shot. */
  silhouette(h = 1.8, colour = "#14171d") {
    const g = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: colour, roughness: 0.9 });
    add(g, new THREE.CapsuleGeometry(h * 0.14, h * 0.45, 8, 16), m, [0, h * 0.5, 0]);
    add(g, new THREE.SphereGeometry(h * 0.085, 24, 16), m, [0, h * 0.86, 0]);
    for (const x of [-1, 1]) add(g, new THREE.CapsuleGeometry(h * 0.045, h * 0.4, 6, 12), m, [x * h * 0.1, h * 0.2, 0]);
    return g;
  },
  /** A small figure seen from behind or far away: clothes in a colour, a plain head, nothing on it. */
  far(h = 1.8, shirt = "#c8402b", trousers = "#2c3340") {
    const g = new THREE.Group();
    add(g, new THREE.CapsuleGeometry(h * 0.13, h * 0.3, 8, 16), mat.plastic(shirt), [0, h * 0.62, 0]);
    add(g, new THREE.SphereGeometry(h * 0.08, 24, 16), mat.plastic("#3a2a22"), [0, h * 0.88, 0]);
    for (const x of [-1, 1]) add(g, new THREE.CapsuleGeometry(h * 0.055, h * 0.38, 6, 12), mat.plastic(trousers), [x * h * 0.07, h * 0.2, 0]);
    return g;
  },
};

/** Fits the sun's shadow box to one object (the subject), so it casts a sharp, visible shadow on the ground. */
export function fitShadows(scene, object, margin = 2) {
  const sun = scene.children.find((c) => c.isDirectionalLight);
  if (!sun) return;
  const sphere = new THREE.Box3().setFromObject(object).getBoundingSphere(new THREE.Sphere());
  const r = sphere.radius + margin;
  const dir = sun.position.clone().sub(sun.target.position).normalize();
  sun.target.position.copy(sphere.center);
  sun.position.copy(sphere.center).addScaledVector(dir, r * 3);
  Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.1, far: r * 6 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.needsUpdate = true;
}

/** Film light: soft contact shadows on every frame, and a blurred background when render({ focus }) gives the
 *  distance in metres to keep sharp (close-ups). Call its render() in window.render(t) instead of renderer.render. */
export function filmLight(renderer, scene, camera) {
  const size = renderer.getSize(new THREE.Vector2());
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const ao = new GTAOPass(scene, camera, size.x, size.y);
  ao.blendIntensity = 1;
  ao.updateGtaoMaterial({ radius: 0.5, distanceFallOff: 1, thickness: 1 });
  composer.addPass(ao);
  const bokeh = new BokehPass(scene, camera, { focus: 5, aperture: 0.012, maxblur: 0.01 });
  composer.addPass(bokeh);
  composer.addPass(new OutputPass());
  return {
    render({ focus } = {}) {
      bokeh.enabled = typeof focus === "number" && focus > 0;
      if (bokeh.enabled) bokeh.uniforms.focus.value = focus;
      composer.render();
    },
  };
}

/** Triangles of the meshes under an object. */
function trianglesOf(o) {
  let n = 0;
  o.traverse((m) => { if (m.isMesh && m.geometry) n += Math.floor((m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3); });
  return n;
}
/** Shown in the frame: it and every parent visible, and in the scene. */
function shown(o) {
  for (let x = o; x; x = x.parent) { if (!x.visible) return false; if (x.isScene) return true; }
  return false;
}

/**
 * The subject the owner picked (film/subject.json names its file and numbered pieces). Builds nothing: it loads the real model,
 * adds it to the scene and returns { root, piece(n), hide(n), show(n) }. Move a piece by its number; hide(n) one glued part to
 * replace it with a moving copy. Call it once.
 */
/** The scene object of each glTF node, asked of the loader by its number. The loader's associations table keeps one node per
 *  shared mesh, so pieces that share a mesh (four identical tyres) would be lost through it. A node not in this scene is left out. */
export async function pieceObjects(gltf, nodes) {
  const inside = (o) => { for (let x = o; x; x = x.parent) if (x === gltf.scene) return true; return false; };
  const out = new Map();
  for (const i of nodes) {
    const o = await gltf.parser.getDependency("node", i).catch(() => null);
    if (o && inside(o)) out.set(i, o);
  }
  return out;
}

export async function loadSubject({ scene, camera, file = "./subject.json" } = {}) {
  if (!scene || !camera) throw new Error("loadSubject needs { scene, camera }");
  const info = await (await fetch(file)).json();
  const gltf = await new GLTFLoader().loadAsync("./" + info.file);
  const root = gltf.scene;
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  const byNode = await pieceObjects(gltf, (info.pieces || []).map((p) => p.node));
  scene.add(root);
  const pieces = (info.pieces || []).map((p) => ({ n: p.n, obj: byNode.get(p.node) || null, triangles: p.triangles || (byNode.get(p.node) ? trianglesOf(byNode.get(p.node)) : 0) }));
  const find = (n) => pieces.find((p) => p.n === n)?.obj || null;
  const box = new THREE.Box3(), corner = new THREE.Vector3();
  if (Object.getOwnPropertyDescriptor(window, "APP_SUBJECT")) throw new Error("loadSubject runs once, and nothing else may set window.APP_SUBJECT.");
  const report = {
    file: info.file,
    loaded: true,
    report() {
      // A piece the page could not find is left out: it is not the page's doing.
      const found = pieces.filter((p) => p.obj);
      const hidden = pieces.filter((p) => p.obj && !shown(p.obj)).map((p) => p.n);
      const total = found.reduce((s, p) => s + p.triangles, 0) || 1;
      const visibleShare = found.filter((p) => !hidden.includes(p.n)).reduce((s, p) => s + p.triangles, 0) / total;
      let onScreen = 0;
      if (shown(root)) {
        camera.updateMatrixWorld();
        box.setFromObject(root);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, behind = 0;
        for (let i = 0; i < 8; i++) {
          corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera);
          if (corner.z > 1) { behind++; continue; }
          x0 = Math.min(x0, corner.x); x1 = Math.max(x1, corner.x); y0 = Math.min(y0, corner.y); y1 = Math.max(y1, corner.y);
        }
        if (behind < 8) {
          const w = Math.max(0, Math.min(1, x1) - Math.max(-1, x0)), h = Math.max(0, Math.min(1, y1) - Math.max(-1, y0));
          onScreen = (w * h) / 4;
        }
      }
      return { hidden, visibleShare: Math.round(visibleShare * 1000) / 1000, onScreen: Math.round(onScreen * 1000) / 1000 };
    },
  };
  Object.defineProperty(window, "APP_SUBJECT", { value: Object.freeze(report), writable: false, configurable: false, enumerable: false });
  return {
    root,
    piece: find,
    hide(n) { const o = find(n); if (o) o.visible = false; },
    show(n) { const o = find(n); if (o) o.visible = true; },
  };
}
