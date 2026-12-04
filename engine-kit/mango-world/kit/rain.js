// Streaks that fall for ever and rings where drops land (world.Rain). Their places come from the Blender kit.
import * as THREE from "three";

const HIGH = 6;
const SPEED = 11;

export class Rain {
  /** info: the place's data; ground: the world height under which no streak is drawn. */
  constructor(info, root, ground) {
    const verts = [];
    const index = [];
    const w = 0.0085;
    for (const [x, y, z, long] of info.drops) {
      for (let k = 0; k < 4; k++) {
        const n = verts.length / 3;
        const a = z + k * HIGH;
        verts.push(x - w, y, a, x + w, y, a, x + w + long * 0.13, y, a + long, x - w + long * 0.13, y, a + long);
        index.push(n, n + 1, n + 2, n, n + 2, n + 3);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    geometry.setIndex(index);
    const water = new THREE.MeshBasicMaterial({
      color: "#DCE8F2", transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide,
      clippingPlanes: [new THREE.Plane(new THREE.Vector3(0, 1, 0), -ground)], // never in front of the open ground
    });
    this.drops = new THREE.Mesh(geometry, water);
    this.drops.frustumCulled = false;
    this.low = info.low;
    const splash = new THREE.MeshStandardMaterial({ color: "#E4EEF6", roughness: 0.2, side: THREE.DoubleSide });
    const ring = new THREE.RingGeometry(0.86, 1, 14);
    this.rings = info.rings.map(([x, y, z, start, every]) => {
      const mesh = new THREE.Mesh(ring, splash);
      mesh.position.set(x, y, z);
      root.add(mesh);
      return { mesh, start, every };
    });
    root.add(this.drops);
    this.objects = [this.drops, ...this.rings.map((r) => r.mesh)];
  }

  at(t) {
    const fallen = (((SPEED * t) % HIGH) + HIGH) % HIGH;
    this.drops.position.set(fallen * -0.13, 0, this.low - fallen);
    for (const { mesh, start, every } of this.rings) {
      const age = (t / every + start) % 1;
      mesh.scale.setScalar(0.015 + 0.085 * age);
      mesh.visible = age <= 0.75;
    }
  }
}
