// The Earth from space: the browser side of engine-kit/blender/kit/place_space.py (Globe, Life). The stars are in the
// place's model file; the globe turns, and the clouds, routes, signal lights and satellites are made here from the
// same rules.
import * as THREE from "three";
import { EARTH, EARTH_RADIUS as RADIUS, arc, cloudSpots, frac, globePoint, globeTurn, satelliteAt, shownCount, turned } from "../place-rules.js";

const ROUTE_POINTS = 48;
const ROUTE_WIDTH = 0.012; // on a globe of radius 1

export function turnGlobe(globe, handle) {
  return () => {
    const [w, x, y, z] = globeTurn(handle.state.face, handle.state.spin);
    globe.quaternion.set(x, y, z, w);
  };
}

const glowing = (colour) => new THREE.MeshBasicMaterial({ color: `#${colour}`, toneMapped: false });

/** The clouds, routes, signal lights and satellites. Returns the mover. */
export function spaceLife(root, handle) {
  const centre = new THREE.Vector3(...EARTH);
  const white = new THREE.MeshStandardMaterial({ color: "#FFFFFF", roughness: 0.9 });
  const clouds = cloudSpots().map(([, , size]) => {
    const shape = new THREE.SphereGeometry(1, 16, 10);
    shape.scale(size * RADIUS, size * 0.7 * RADIUS, size * 0.05 * RADIUS);
    const c = new THREE.Mesh(shape, white);
    root.add(c);
    return c;
  });
  const gold = glowing("FFD23F");
  const routes = Array.from({ length: 6 }, () => {
    const r = new THREE.Mesh(new THREE.BufferGeometry(), gold);
    root.add(r);
    return r;
  });
  const pulses = Array.from({ length: 6 }, () => {
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.035 * RADIUS, 16, 10), glowing("FFFFFF"));
    root.add(p);
    return p;
  });
  const metal = new THREE.MeshStandardMaterial({ color: "#C9CED6", roughness: 0.35, metalness: 0.6 });
  const panel = new THREE.MeshStandardMaterial({ color: "#2D4FA8", roughness: 0.3, metalness: 0.2 });
  const satellites = Array.from({ length: 3 }, () => {
    const s = new THREE.Group();
    s.add(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.24), metal));
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.2, 0.02), panel);
      wing.position.x = side * 0.38;
      s.add(wing);
    }
    root.add(s);
    return s;
  });
  const up = new THREE.Vector3(0, 0, 1);
  const shapes = new Map(); // the route drawn last, so a tube is made only when it changes
  return (t) => {
    const s = handle.state;
    const q = globeTurn(s.face, s.spin);
    const on = (p, lift = 1) => new THREE.Vector3(...turned(q, p)).multiplyScalar(RADIUS * lift).add(centre);
    for (const [i, [lat, lon]] of cloudSpots().entries()) {
      const n = new THREE.Vector3(...turned(q, globePoint(lat, lon)));
      clouds[i].visible = s.clouds;
      clouds[i].position.copy(n.clone().multiplyScalar(RADIUS * 1.006).add(centre));
      clouds[i].quaternion.setFromUnitVectors(up, n.normalize());
    }
    const list = s.routes ?? [];
    for (const [i, route] of routes.entries()) {
      const pulse = pulses[i];
      if (i >= list.length) {
        route.visible = pulse.visible = false;
        continue;
      }
      const [a, b, amount] = list[i];
      const pts = arc(a, b, ROUTE_POINTS);
      const key = `${a}|${b}|${amount}|${q.join(",")}`;
      if (shapes.get(i) !== key) {
        // only the drawn part, as Blender's bevel ends at `amount` of the line
        const upto = amount * (ROUTE_POINTS - 1);
        const j = Math.floor(upto);
        const drawn = pts.slice(0, j + 1).map((p) => on(p, 1.01));
        if (j < ROUTE_POINTS - 1 && upto > j) drawn.push(on(pts[j].map((v, k) => v + (pts[j + 1][k] - v) * (upto - j)), 1.01));
        route.geometry.dispose();
        route.geometry = drawn.length >= 2 ? new THREE.TubeGeometry(new THREE.CatmullRomCurve3(drawn, false, "catmullrom", 0), Math.max(2, drawn.length * 2), ROUTE_WIDTH * RADIUS, 8, false) : new THREE.BufferGeometry();
        shapes.set(i, key);
      }
      route.visible = amount > 0;
      const u = s.signal === null || s.signal === undefined ? null : frac(s.signal);
      pulse.visible = u !== null && u <= amount;
      if (pulse.visible) {
        const f = u * (ROUTE_POINTS - 1);
        const j = Math.min(Math.floor(f), ROUTE_POINTS - 2);
        const p = pts[j].map((v, k) => v + (pts[j + 1][k] - v) * (f - j));
        pulse.position.copy(on(p, 1.01));
      }
    }
    const shown = shownCount(s.satellites, 1);
    for (const [i, sat] of satellites.entries()) {
      sat.visible = i < shown;
      sat.position.copy(new THREE.Vector3(...satelliteAt(t, i)).multiplyScalar(RADIUS).add(centre));
      sat.rotation.z = t * 0.3 + i;
    }
  };
}
