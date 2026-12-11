// Inside-the-machine action (kit 2): cut a machine open and show what moves inside it. Every tool returns
// { set(t) } and is driven by the time t alone, so any frame renders the same whenever it is asked for.
// Tools that make something new (lumps, pour, flow) also return { object }: add it where it belongs.
import { THREE, mat } from "./real.js";

const clamp01 = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
/** A fixed number in 0..1 for (i, k): the same on every frame (no random numbers). */
const hash = (i, k = 0) => { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
const valueAt = (v, t) => (typeof v === "function" ? v(t) : v);

/** The radius of a lathe profile [[r, y], …] (y going up) at height y; 0 outside it. */
export function radiusAt(profile, y) {
  if (y < profile[0][1] || y > profile.at(-1)[1]) return 0;
  for (let i = 1; i < profile.length; i++) {
    const [r0, y0] = profile[i - 1], [r1, y1] = profile[i];
    if (y <= y1) return y1 === y0 ? Math.max(r0, r1) : r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
  }
  return profile.at(-1)[0];
}

/** Where a level surface crosses height y, in a container turned by `tilt` about z: x·sin(tilt) + y·cos(tilt) = level. */
export function levelX(y, tilt, level) {
  return (level - Math.cos(tilt) * y) / Math.sin(tilt);
}

/** The container's turn about z, measured from world up, so what is inside stays level whatever it does. */
function tiltOf(container) {
  container.updateWorldMatrix(true, false);
  const q = container.getWorldQuaternion(new THREE.Quaternion()).invert();
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  return Math.atan2(up.x, up.y);
}

/** The open cut-away above this container, if any: its open(t). */
function cutOpen(container, t) {
  for (let o = container; o; o = o.parent) if (o.userData.cutaway) return clamp01(o.userData.cutaway.open(t));
  return 0;
}

/** The solid face where a cut at z = 0 slices the mass: everything inside the profile below the level surface. */
function capShape(profile, tilt, level, inset) {
  const s = Math.sin(tilt), c = Math.cos(tilt), y0 = profile[0][1], y1 = profile.at(-1)[1], rows = [];
  for (let i = 0; i <= 96; i++) {
    const y = y0 + ((y1 - y0) * i) / 96, R = Math.max(radiusAt(profile, y) - inset, 0);
    let lo = -R, hi = R;
    if (Math.abs(s) < 1e-6) { if (c * y > level) continue; }
    else if (s > 0) hi = Math.min(R, (level - c * y) / s);
    else lo = Math.max(-R, (level - c * y) / s);
    if (hi - lo > 1e-4) rows.push([lo, hi, y]);
  }
  if (rows.length < 2) return null;
  const shape = new THREE.Shape();
  shape.moveTo(rows[0][0], rows[0][2]);
  for (const [lo, , y] of rows) shape.lineTo(lo, y);
  for (const [, hi, y] of [...rows].reverse()) shape.lineTo(hi, y);
  return shape;
}

function capMesh(container, colour) {
  const face = Object.assign(mat.stone([3, 3]), { map: null, color: new THREE.Color(colour), emissive: new THREE.Color(colour), emissiveIntensity: 0.08, roughness: 0.95, side: THREE.DoubleSide });
  const m = new THREE.Mesh(new THREE.BufferGeometry(), face);
  m.position.z = -0.005;
  m.userData.noCut = true;
  m.visible = false;
  container.add(m);
  return {
    set(shape, show) {
      m.visible = show && !!shape;
      if (!m.visible) return;
      m.geometry.dispose();
      m.geometry = new THREE.ShapeGeometry(shape, 1);
    },
  };
}

/**
 * Cut the near side of `object` away so the inside shows. open(t) runs 0 (closed) to 1 (cut through the middle).
 * The cut keeps the side of the plane its normal points to; the default keeps the far half from a camera on +z.
 * Solid faces are filled for masses (wetMass, liquid) inside it, for a cut along their own z.
 */
export function cutaway(object, { normal = [0, 0, -1], open }) {
  const n = new THREE.Vector3(...normal).normalize();
  const sphere = new THREE.Box3().setFromObject(object).getBoundingSphere(new THREE.Sphere());
  const plane = new THREE.Plane(n, 0);
  object.userData.cutaway = { open };
  const clip = () => object.traverse((o) => {
    if (!o.isMesh || o.userData.noCut || o.userData.cut) return;
    o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
    for (const m of [o.material].flat()) Object.assign(m, { clippingPlanes: [plane], clipShadows: true, side: THREE.DoubleSide });
    o.userData.cut = true;
  });
  return {
    plane,
    set(t) {
      clip(); // also catches parts added after the cut-away was made
      plane.constant = -n.dot(sphere.center) + sphere.radius * (1 - clamp01(open(t))) + 1e-3;
    },
  };
}

/**
 * Wet, heavy mass (concrete, dough, mud) inside a container whose inside is the lathe `profile` [[r, y], …].
 * Put it in the container group that tilts but does not turn; turn the drum inside it with spin(). The surface stays
 * level with the ground at height `level` (container space, a number or level(t)), churns, and carries stones.
 */
export function wetMass(container, { profile, level, churn = 1, stones = 400, colour = "#76716a", cut = "#a29c90", inset = 0.06 }) {
  const NA = 90, NB = 60, pos = new Float32Array((NA + 1) * (NB + 1) * 3), idx = [];
  for (let i = 0; i < NA; i++) for (let k = 0; k < NB; k++) { const a = i * (NB + 1) + k; idx.push(a, a + 1, a + NB + 1, a + 1, a + NB + 2, a + NB + 1); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const surface = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ color: colour, roughness: 0.7, clearcoat: 0.2, clearcoatRoughness: 0.5, side: THREE.DoubleSide }));
  surface.castShadow = surface.receiveShadow = true;
  container.add(surface);
  const rocks = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshPhysicalMaterial({ color: "#7f7a70", roughness: 0.4, clearcoat: 0.6 }), Math.max(stones, 1));
  rocks.castShadow = true;
  container.add(rocks);
  const face = capMesh(container, cut);
  const reach = Math.max(...profile.map(([r, y]) => Math.hypot(r, y))) + 0.1;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();

  return {
    set(t) {
      const tilt = tiltOf(container), s = Math.sin(tilt), c = Math.cos(tilt), lv = valueAt(level, t);
      // the level plane: p(a, b) = up·level + a·across + b·z, cut to the inside of the profile
      const row = (a) => { const x = s * lv + a * c, y = c * lv - a * s; const R = Math.max(radiusAt(profile, y) - inset, 0); return [x, y, Math.sqrt(Math.max(R * R - x * x, 0))]; };
      let a0 = null, a1 = null;
      for (let i = 0; i <= 400; i++) { const a = -reach + (2 * reach * i) / 400; if (row(a)[2] > 1e-3) { a0 ??= a; a1 = a; } }
      surface.visible = rocks.visible = a0 !== null;
      if (a0 !== null) {
        for (let i = 0; i <= NA; i++) {
          const a = a0 + ((a1 - a0) * i) / NA, [x, y, half] = row(a);
          for (let k = 0; k <= NB; k++) {
            const b = -half + (2 * half * k) / NB, f = half ? b / half : 0, edge = 1 - Math.pow(Math.abs(f), 6);
            const bump = churn * (0.06 * Math.sin(a * 5.3 + t * 2.1) * Math.sin(b * 6.1 - t * 1.7) + 0.035 * Math.sin(a * 13 + b * 11 + t * 3.3)) + 0.02 * Math.sin(a * 29 - b * 23);
            const lift = bump * edge + 0.1 * churn * Math.max(0, f), o = (i * (NB + 1) + k) * 3;
            pos[o] = x + s * lift; pos[o + 1] = y + c * lift; pos[o + 2] = b;
          }
        }
        geo.attributes.position.needsUpdate = true;
        geo.computeVertexNormals();
        for (let i = 0; i < stones; i++) {
          const [x, y, half] = row(a0 + (a1 - a0) * (0.03 + 0.94 * hash(i, 1)));
          const b = half * (2 * ((hash(i, 2) + t * 0.08 * churn) % 1) - 1), size = 0.02 + hash(i, 3) * 0.035;
          v.set(x - s * size * 0.3, y - c * size * 0.3, b); // half sunk
          e.set(hash(i, 4) * 6 + t * 2 * churn, hash(i, 5) * 6, hash(i, 6) * 6);
          rocks.setMatrixAt(i, m4.compose(v, q.setFromEuler(e), sc.set(size * 1.3, size * 0.8, size)));
        }
        rocks.instanceMatrix.needsUpdate = true;
      }
      face.set(capShape(profile, tilt, lv, inset), cutOpen(container, t) > 0.02);
    },
  };
}

/**
 * Pieces carried along `along` ([[x, y, z], …], in the space you add `object` to) for `carry` seconds, then dropped
 * back to the start over `drop` seconds. spread: [x, y, z] metres the pieces scatter around the path. A dropping piece stretches along its fall and leaves a drip behind it.
 */
export function lumps({ along, count = 40, carry = 1.4, drop = 0.6, size = 0.05, spread = [size * 4, size * 4, size * 4], colour = "#76716a" }) {
  const curve = new THREE.CatmullRomCurve3(along.map((p) => new THREE.Vector3(...p)));
  const start = curve.getPoint(0), end = curve.getPoint(1);
  const object = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshPhysicalMaterial({ color: colour, roughness: 0.65, clearcoat: 0.25, clearcoatRoughness: 0.5 }), count * 2);
  object.castShadow = true;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(), j = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
  const fall = end.clone().sub(start).normalize().negate();
  const along1 = new THREE.Quaternion().setFromUnitVectors(Y, fall);
  return {
    object,
    set(t) {
      const cycle = carry + drop;
      for (let i = 0; i < count; i++) {
        const ph = ((t / cycle + i / count) % 1) * cycle, r = size * (0.7 + 0.6 * hash(i, 7));
        j.set((hash(i, 8) - 0.5) * spread[0], (hash(i, 9) - 0.5) * spread[1], (hash(i, 10) - 0.5) * spread[2]);
        let dripScale = 0;
        if (ph < carry) {
          v.copy(curve.getPoint(ph / carry)).add(j);
          q.identity(); sc.set(r * 1.2, r * 0.85, r);
        } else {
          const f = (ph - carry) / drop, stretch = 1 + 1.6 * Math.sin(Math.PI * Math.min(f * 1.2, 1));
          v.copy(end).lerp(start, f * f).add(j);
          q.copy(along1); sc.set(r / Math.sqrt(stretch), r * stretch, r / Math.sqrt(stretch));
          if (f < 0.85) { dripScale = r * 0.45 * (1 - f); }
        }
        object.setMatrixAt(i, m4.compose(v, q, sc));
        // the drip: a small drop left behind the falling piece, on the way it came from
        const d = v.clone().addScaledVector(fall, -r * 3);
        object.setMatrixAt(count + i, m4.compose(d, q, sc.set(dripScale, dripScale * 1.6, dripScale)));
      }
      object.instanceMatrix.needsUpdate = true;
    },
  };
}

/** A pour from `from` to `to` ([x, y, z] in the space you add `object` to): a falling stream and a pool spreading where it lands. rate: 0..1, or rate(t). */
export function pour({ from, to, rate = 1, colour = "#9d988f", width = 0.12, spread = 0.5 }) {
  const object = new THREE.Group(), m = mat.wet(colour);
  const stream = new THREE.Mesh(new THREE.BufferGeometry(), m);
  const pool = new THREE.Mesh(new THREE.CircleGeometry(1, 64), m);
  stream.castShadow = pool.receiveShadow = true;
  pool.rotation.x = -Math.PI / 2;
  pool.position.set(to[0], to[1] + 0.004, to[2]);
  object.add(stream, pool);
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to), mid = new THREE.Vector3(b.x, a.y, b.z).lerp(a, 0.5);
  const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
  return {
    object,
    set(t) {
      const r = clamp01(valueAt(rate, t));
      stream.visible = r > 0.01;
      if (stream.visible) { stream.geometry.dispose(); stream.geometry = new THREE.TubeGeometry(curve, 48, width * (0.4 + 0.6 * r), 16, false); }
      let amount = 0;
      for (let i = 0; i < 60; i++) amount += clamp01(valueAt(rate, (t * (i + 0.5)) / 60)) * (t / 60);
      const R = Math.sqrt(spread * amount);
      pool.visible = R > 0.01;
      pool.scale.setScalar(Math.max(R, 1e-3));
    },
  };
}

/** Liquid standing in an upright container whose inside is the lathe `profile`; level(t) is its height in metres. */
export function liquid(container, { profile, level, colour = "#7cc4ec", cut = "#5aa9d6", inset = 0.02 }) {
  const body = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshPhysicalMaterial({ color: colour, roughness: 0.06, transmission: 0.45, thickness: 0.6, transparent: true, opacity: 0.92, side: THREE.DoubleSide }));
  body.receiveShadow = true;
  container.add(body);
  const face = capMesh(container, cut);
  face.set(null, false);
  return {
    set(t) {
      const h = valueAt(level, t), pts = [];
      for (const [r, y] of profile) if (y < h) pts.push(new THREE.Vector2(Math.max(r - inset, 0.001), y));
      body.visible = pts.length > 0 && h > profile[0][1];
      if (body.visible) {
        pts.push(new THREE.Vector2(Math.max(radiusAt(profile, h) - inset, 0.001), h), new THREE.Vector2(0.001, h));
        body.geometry.dispose();
        body.geometry = new THREE.LatheGeometry(pts, 96);
      }
      face.set(capShape(profile, 0, h, inset), body.visible && cutOpen(container, t) > 0.02);
    },
  };
}

/** Bubbles or lumps moving along `path` ([[x, y, z], …]) at `speed` metres a second. */
export function flow(path, { speed = 0.5, kind = "bubbles", count = 30, size = 0.04, colour }) {
  const curve = new THREE.CatmullRomCurve3(path.map((p) => new THREE.Vector3(...p))), len = curve.getLength();
  const material = kind === "bubbles"
    ? new THREE.MeshPhysicalMaterial({ color: colour ?? "#ffffff", roughness: 0.04, transmission: 0.9, thickness: 0.05, transparent: true, opacity: 0.85 })
    : mat.wet(colour ?? "#7f7a70");
  const object = new THREE.InstancedMesh(kind === "bubbles" ? new THREE.SphereGeometry(1, 20, 14) : new THREE.IcosahedronGeometry(1, 1), material, count);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  return {
    object,
    set(t) {
      for (let i = 0; i < count; i++) {
        const f = (i / count + (t * speed) / len + hash(i, 11) * 0.02) % 1, r = size * (0.6 + 0.6 * hash(i, 12)) * (kind === "bubbles" ? 0.7 + 0.5 * f : 1);
        v.copy(curve.getPoint(f));
        v.x += Math.sin(t * 5 + i) * size * 0.6; v.z += Math.cos(t * 4 + i * 1.7) * size * 0.6;
        object.setMatrixAt(i, m4.compose(v, q.identity(), sc.setScalar(r)));
      }
      object.instanceMatrix.needsUpdate = true;
    },
  };
}

/** Turn `part` about its own axis at `speed` radians a second. */
export function spin(part, { axis = "y", speed = 1 } = {}) {
  const base = part.rotation[axis];
  return { set(t) { part.rotation[axis] = base + t * speed; } };
}
