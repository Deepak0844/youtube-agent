// The village pond (world.Pond): still water with small rings of waves. Its bank of earth is part of the model file.
import * as THREE from "three";
import { colour } from "../ground.js";

const N = 48; // points round it
const M = 10; // rings out from its middle

export class Pond {
  constructor(surfaces, { at, rx, ry }) {
    this.points = [];
    for (let j = 0; j <= M; j++) {
      const u = 0.02 + (0.98 * j) / M;
      for (let i = 0; i < N; i++) {
        const a = (Math.PI * 2 * i) / N;
        this.points.push([rx * u * Math.cos(a), ry * u * Math.sin(a)]);
      }
    }
    const index = [];
    for (let j = 0; j < M; j++) {
      for (let i = 0; i < N; i++) {
        const [a, b, c, d] = [j * N + i, (j + 1) * N + i, (j + 1) * N + ((i + 1) % N), j * N + ((i + 1) % N)];
        index.push(a, b, c, a, c, d); // seen from above
      }
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.points.flatMap(([x, y]) => [x, y, 0]), 3));
    this.geometry.setIndex(index);
    this.mesh = new THREE.Mesh(this.geometry, colour(surfaces, "pond_water", "3E93B5", 0.06));
    this.mesh.position.set(...at);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.at(0);
  }

  at(t) {
    const position = this.geometry.attributes.position;
    this.points.forEach(([x, y], i) => position.setZ(i, 0.01 * Math.sin(5.1 * x + 1.9 * t) + 0.008 * Math.sin(6.7 * y - 2.6 * t + 2.1 * x)));
    position.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }
}
