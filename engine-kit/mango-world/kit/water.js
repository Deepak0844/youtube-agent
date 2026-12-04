// Open water with moving waves (world.Water). Its front side (at y0) can be seen where the ground is cut open.
import * as THREE from "three";
import { dress } from "./surfaces.js";

export class Water {
  constructor(surfaces, x0, x1, y0, y1, z, { waves = 0.1, deep = 1 } = {}) {
    this.box = [x0, x1, y0, y1];
    this.z = z;
    this.waves = waves;
    this.deep = deep;
    const n = (this.nx = Math.min(140, Math.max(12, Math.floor((x1 - x0) / 0.12))));
    const m = (this.ny = Math.min(90, Math.max(6, Math.floor((y1 - y0) / 0.12))));
    const top = (n + 1) * (m + 1);
    const index = [];
    const quad = (a, b, c, d) => index.push(a, b, c, a, c, d);
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) quad(j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i);
    for (let i = 0; i < n; i++) quad(top + i, top + i + 1, top + n + 1 + i + 1, top + n + 1 + i);
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3 * (top + 2 * (n + 1))), 3));
    this.geometry.setIndex(index);
    const material = new THREE.MeshStandardMaterial({ name: "water", color: "#2C9FD6", roughness: 0.07, transparent: true, opacity: 0.72, depthWrite: false });
    this.mesh = new THREE.Mesh(this.geometry, dress(material, surfaces, true));
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.set(0);
  }

  height(x, y, t) {
    return this.waves * (0.5 * Math.sin(1.3 * x + 1.6 * t) + 0.28 * Math.sin(2.3 * x - 1.1 * y + 2.3 * t + 1) + 0.16 * Math.sin(3.9 * y + 1.7 * x - 2.9 * t) + 0.08 * Math.sin(7.1 * x + 5.3 * y + 4.1 * t));
  }

  /** amount 0 to 1 is how rough it is; rise lifts the water by so many metres. */
  set(t, { amount = 1, rise = 0 } = {}) {
    const [x0, x1, y0, y1] = this.box;
    const { nx: n, ny: m } = this;
    const out = this.geometry.attributes.position.array;
    let k = 0;
    const put = (x, y, z) => {
      out[k++] = x;
      out[k++] = y;
      out[k++] = z;
    };
    for (let j = 0; j <= m; j++) {
      const y = y0 + ((y1 - y0) * j) / m;
      for (let i = 0; i <= n; i++) {
        const x = x0 + ((x1 - x0) * i) / n;
        put(x, y, this.z + rise + amount * this.height(x, y, t));
      }
    }
    for (let i = 0; i <= n; i++) put(x0 + ((x1 - x0) * i) / n, y0, this.z - this.deep);
    out.copyWithin(k, 0, 3 * (n + 1));
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }
}
