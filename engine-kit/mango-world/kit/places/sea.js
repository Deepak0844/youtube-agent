// The sea (world.Sea): waves that roll to the sand, with foam where they break and where they end, and what floats on
// them (world.Afloat). All of it comes from t. The heights are maths.js's.
import * as THREE from "three";
import { NOISE } from "../surfaces.js";
import { seaWave } from "../maths.js";

/** Places from a, in steps that grow by k, until they reach end. */
function grow(a, step, k, end) {
  const out = [a];
  for (let i = 1; (step * (k ** (i + 1) - 1)) / (k - 1) < end; i++) out.push(out.at(-1) + step * k ** i);
  return out;
}
const range = (a, b, step) => Array.from({ length: Math.ceil((b - a) / step - 1e-9) }, (_, i) => a + i * step);

/** The water's material. most: how solid the deepest water is. paint: foam and depth, 0 to 1, at every point. */
function material(most, drift) {
  const m = new THREE.MeshPhysicalMaterial({ name: "sea", roughness: 0.1, transparent: true, specularIntensity: 0.08 });
  const stops = ["#45D3CF", "#1B9FD0", "#0B5AA6"].map((c) => new THREE.Color(c));
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { sShallow: { value: stops[0] }, sMiddle: { value: stops[1] }, sDeep: { value: stops[2] }, sMost: { value: most }, sDrift: drift });
    shader.vertexShader =
      "attribute vec2 paint;\nvarying vec2 sPaint;\nvarying vec3 sAt;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nsPaint = paint;\nsAt = position;");
    shader.fragmentShader =
      "varying vec2 sPaint;\nvarying vec3 sAt;\nuniform vec3 sShallow, sMiddle, sDeep;\nuniform float sMost;\nuniform vec2 sDrift;\n" + NOISE +
      shader.fragmentShader
        .replace("#include <color_fragment>", `#include <color_fragment>
  float sPuff = wfbm((sAt + vec3(sDrift, 0.0)) * 2.6);
  float sFar = clamp(sPaint.y, 0.0, 1.0);
  vec3 sWater = sFar < 0.35 ? mix(sShallow, sMiddle, sFar / 0.35) : mix(sMiddle, sDeep, (sFar - 0.35) / 0.65);
  // foam is torn by the pattern: full foam stays whole, thin foam becomes flecks
  float sTorn = clamp((sPaint.x * 2.2 + sPuff - 0.78) * 3.0 - 0.15, 0.0, 1.0);
  diffuseColor.rgb = mix(sWater, vec3(1.0), sTorn);
  diffuseColor.a = max(mix(0.5, sMost, clamp(sFar / 0.42, 0.0, 1.0)), sTorn);`)
        .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
  {
    vec3 sSx = dFdx(-vViewPosition), sSy = dFdy(-vViewPosition);
    vec3 sR1 = cross(sSy, normal), sR2 = cross(normal, sSx);
    float sDet = dot(sSx, sR1) * faceDirection;
    float sHm = sPuff * 0.021;
    normal = normalize(abs(sDet) * normal - sign(sDet) * (dFdx(sHm) * sR1 + dFdy(sHm) * sR2));
  }`);
  };
  m.customProgramCacheKey = () => "sea";
  return m;
}

/** A sheet of rows x columns points whose heights and paint change. */
function sheet(columns, rows, mat, join = (r) => true) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3 * columns * rows), 3));
  geometry.setAttribute("paint", new THREE.BufferAttribute(new Float32Array(2 * columns * rows), 2));
  const index = [];
  for (let r = 0; r < rows - 1; r++) {
    if (!join(r)) continue;
    for (let i = 0; i < columns - 1; i++) {
      const a = r * columns + i;
      index.push(a, a + 1, a + columns + 1, a, a + columns + 1, a + columns);
    }
  }
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

export class Sea {
  /** cut: whether the ground is cut open (then the sea starts at the front and shows its side); half: the cut's width. */
  constructor(cut, half) {
    const right = grow(13, 0.16, 1.16, 320);
    const left = grow(6, 0.16, 1.16, 110);
    this.xs = [...left.slice(1).reverse().map((x) => -x), ...range(-6, 13, 0.15), ...right];
    const near = range(cut ? 0 : -10, 13, 0.15);
    this.ys = [...(cut ? [] : [-40, -25, -15]), ...near, ...grow(13, 0.16, 1.12, 330)];
    this.drift = { value: new THREE.Vector2() };
    this.top = sheet(this.xs.length, this.ys.length, material(0.93, this.drift));
    this.meshes = [this.top];
    if (cut) {
      this.cutX = this.xs.filter((x) => Math.abs(x) <= half);
      const mat = material(0.8, this.drift);
      mat.side = THREE.DoubleSide;
      // four rows: the water's top, a bright line under it, the same line again as water, and the sand
      this.side = sheet(this.cutX.length, 4, mat, (r) => r !== 1);
      this.meshes.push(this.side);
    }
    this.at(0);
  }

  at(t) {
    this.drift.value.set(0.25 * t, 0.1 * t);
    const put = (mesh, k, x, y, z, foam, deep) => {
      mesh.geometry.attributes.position.setXYZ(k, x, y, z);
      mesh.geometry.attributes.paint.setXY(k, foam, deep);
    };
    this.ys.forEach((y, j) => {
      this.xs.forEach((x, i) => {
        const w = seaWave(x, y, t);
        put(this.top, j * this.xs.length + i, x, y, w.z, w.foam, Math.max(0, Math.min(1, w.deep / 1.9)));
      });
    });
    if (this.side) {
      const n = this.cutX.length;
      this.cutX.forEach((x, i) => {
        const w = seaWave(x, this.ys[0], t);
        const top = Math.max(w.z, w.sand);
        const rim = Math.max(top - 0.04, w.sand); // a bright line where the water's surface is cut
        put(this.side, i, x, -0.005, top, 1, 0);
        put(this.side, n + i, x, -0.005, rim, 1, 0);
        put(this.side, 2 * n + i, x, -0.005, rim, 0, Math.max(0, Math.min(0.4, (top - w.sand) / 3)));
        put(this.side, 3 * n + i, x, -0.005, w.sand, 0, Math.max(0, Math.min(1, (top - w.sand) / 2.2)));
      });
    }
    for (const { geometry } of this.meshes) {
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.paint.needsUpdate = true;
      geometry.computeVertexNormals();
    }
  }
}

/** Moves a library object put at (x, y) so that it rides the water there. */
export const afloat = (thing, { x, y, turn }) => (t) => {
  thing.position.set(x, y, seaWave(x, y, t).z - 0.22);
  thing.rotation.set(0.04 * Math.sin(1.1 * t), 0.06 * Math.sin(1.5 * t + 1), (turn * Math.PI) / 180, "ZYX");
};
