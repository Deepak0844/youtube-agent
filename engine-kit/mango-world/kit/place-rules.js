// Pure rules of the newer places, the same as engine-kit/blender/kit/place_rules.py (held equal by
// tests/unit/places.test.ts). Errors are plain Errors.

/** An amount from 0 to 1, never silently changed. */
export function amount(name, value) {
  if (typeof value !== "number" || !(value >= 0 && value <= 1)) throw new Error(`${name} must be a number from 0 to 1.`);
  return value;
}

/** How many of n things show for a share 0 to 1: a half rounds up, the same in both looks. */
export function shownCount(share, n) {
  return Math.floor(share * n + 0.5);
}

export const frac = (x) => x - Math.floor(x);

/** Which of the film's places shows: the one kit.go chose this frame, else the first. */
export function shownPlace(chosen, places) {
  if (chosen === null || chosen === undefined) return 0;
  if (!(Number.isInteger(chosen) && chosen >= 0 && chosen < places.length)) throw new Error("kit.go takes a place that kit.place returned.");
  return chosen;
}

/** Whether a data centre lamp is lit at t. Each lamp blinks at its own pace; busy is the share of time it is lit. */
export function lampOn(t, index, busy) {
  amount("busy", busy);
  const rate = 1.5 + (((index * 53 + 7) % 41) / 41) * 2.5;
  const phase = ((index * 37 + 11) % 97) / 97;
  return frac(t * rate + phase) < busy;
}

// ---------------- underwater ----------------
export const SURFACE = 8; // the sea's surface above the seabed, metres
const RAYS = [[-3.0, 4.0, 0.9], [-0.6, 6.5, 1.4], [1.9, 3.6, 0.7], [3.6, 8.0, 1.2], [-5.6, 9.0, 1.0], [0.9, 11.0, 1.6], [6.2, 5.5, 0.8]];
const SLANT = [-1.4, 1.8];

/** The sand's height: low ripples, rising gently behind the open water the camera looks into. */
export function seabedHeight(x, y) {
  const d = Math.max(0, y - 2.5);
  return 0.05 * Math.sin(0.9 * x + 0.4 * y) + 0.04 * Math.sin(1.7 * y - 0.6 * x) + Math.min(3, 0.02 * d * d);
}

/** The deep sea's cable, lying on the seabed along x at y 3. */
export function cablePoints() {
  const out = [];
  for (let x = -24; x <= 24; x++) out.push([x, 3, seabedHeight(x, 3) + 0.09]);
  return out;
}

/** Shafts of light from the surface down to the seabed: four corners each, foot first. */
export function rayQuads() {
  return RAYS.map(([x, y, w]) => [[x - w / 2, y, 0], [x + w / 2, y, 0], [x + w / 2 + SLANT[0], y + SLANT[1], SURFACE], [x - w / 2 + SLANT[0], y + SLANT[1], SURFACE]]);
}

const CABLE_LENGTH = 48; // the cable runs from x -24 to 24
export const FISH = 12;
export const BUBBLES = 18;
const BUBBLE_FROM = [[-2.6, 4.2, 0.9], [2.4, 5.0, 0.3], [-0.8, 6.5, 0.2]]; // the rock, the kelp and a crack in the sand
const RISE = 4; // how high a bubble goes before it is gone, metres

/** How far along a cable of this length a signal is (0 to 1) after so many metres: it wraps round. */
export function signalAt(distance, length) {
  return frac(distance / length);
}

/** Where the signal's light is on the deep sea's cable after so many metres. */
export function pulseAt(distance) {
  const x = -CABLE_LENGTH / 2 + CABLE_LENGTH * signalAt(distance, CABLE_LENGTH);
  return [x, 3, seabedHeight(x, 3) + 0.09];
}

/** Where fish number `index` is at t: each swims its own slow ring, some one way, some the other. */
export function fishAt(t, index) {
  const speed = 0.25 + (((index * 29 + 3) % 17) / 17) * 0.25;
  const r = 1.5 + ((index * 13 + 5) % 7) * 0.4;
  const [cx, cy, cz] = [-4 + ((index * 31 + 7) % 9), 4 + ((index * 17 + 2) % 7) * 1.1, 1 + ((index * 23 + 1) % 5) * 0.45];
  const a = (t * speed + index * 1.7) * (index % 2 ? 1 : -1);
  return [cx + r * Math.cos(a), cy + 0.5 * r * Math.sin(a), cz + 0.15 * Math.sin(t * 1.3 + index)];
}

/** Where bubble number `index` is at t: rising from one of three places, wobbling, gone at RISE metres up. */
export function bubbleAt(t, index) {
  const [x, y, z] = BUBBLE_FROM[index % 3];
  const k = frac((t * 0.6) / RISE + index * 0.137);
  return [x + 0.05 * Math.sin(t * 5 + index), y + 0.04 * Math.cos(t * 4 + index), z + RISE * k];
}

/** A value a film sets on a place, checked; what the place keeps. */
export function checkSet(place, light, key, value) {
  if (key === "signal") {
    if (place === "underwater" && light !== "deep") throw new Error('only "deep" has a cable: leave out signal.');
    if (value === null || value === undefined) return null;
    if (typeof value !== "number") throw new Error("signal is metres along the cable: a number.");
    return value;
  }
  if (key === "face") {
    globePoint(...city(value));
    return value;
  }
  if (key === "routes") {
    if (value === null || value === undefined) return null;
    if (value.length > 6) throw new Error("at most 6 routes.");
    for (const r of value) {
      if (r.length !== 3) throw new Error("a route is [from, to, amount].");
      arc(r[0], r[1], 2);
      if (typeof r[2] !== "number" || !(r[2] >= 0 && r[2] <= 1)) throw new Error("a route's amount must be from 0 to 1.");
    }
    return value.map((r) => [...r]);
  }
  if (key === "satellites") {
    if (typeof value !== "number" || !(value >= 0 && value <= 3)) throw new Error("satellites must be from 0 to 3.");
    return value;
  }
  if (key === "clouds") {
    if (typeof value !== "boolean") throw new Error("clouds is true or false.");
    return value;
  }
  if (key === "spin") {
    if (typeof value !== "number") throw new Error("spin is a number of turns.");
    return value;
  }
  return amount(key, value);
}

// ---------------- space ----------------
export const EARTH = [0, 12, 1.6]; // the globe's centre in the place
export const EARTH_RADIUS = 4.5;

/** Where a city is in the place now, or null while it is on the far side of the Earth. */
export function earthSpot(where, face, spin) {
  const p = globeSpot(where, face, spin);
  return p === null ? null : [0, 1, 2].map((i) => EARTH[i] + EARTH_RADIUS * p[i]);
}
const CITIES = {
  Chennai: [13.08, 80.27], Mumbai: [19.08, 72.88], Delhi: [28.61, 77.21], Singapore: [1.35, 103.82], Dubai: [25.2, 55.27],
  London: [51.51, -0.13], "New York": [40.71, -74.01], Tokyo: [35.68, 139.69], Sydney: [-33.87, 151.21],
};

/** [latitude, longitude] of a city from the list, or of a [latitude, longitude] given. */
export function city(where) {
  const names = Object.keys(CITIES).join(", ");
  if (typeof where === "string") {
    if (!(where in CITIES)) throw new Error(`"${where}" is not a city here. Cities: ${names}. Or give [latitude, longitude].`);
    return [...CITIES[where]];
  }
  if (!(Array.isArray(where) && where.length === 2 && where.every((v) => typeof v === "number"))) throw new Error(`A place on the Earth is a city (${names}) or [latitude, longitude].`);
  return [where[0], where[1]];
}

/** Where a latitude and longitude lie on a globe of radius 1 that has not turned: 0/0 faces the camera (-y), north up, east right. */
export function globePoint(lat, lon) {
  if (!(lat >= -90 && lat <= 90)) throw new Error("latitude must be from -90 to 90.");
  const a = (lat * Math.PI) / 180;
  const b = (lon * Math.PI) / 180;
  return [Math.cos(a) * Math.sin(b), -Math.cos(a) * Math.cos(b), Math.sin(a)];
}

/** How the globe turns (a quaternion w, x, y, z) so `where` faces the camera: about the pole by -longitude plus spin turns, then tilted by +latitude. */
export function globeTurn(where, spin) {
  const [lat, lon] = city(where);
  globePoint(lat, lon);
  const a = (-lon * Math.PI) / 180 + spin * 2 * Math.PI;
  const b = (lat * Math.PI) / 180;
  const [cz, sz, cx, sx] = [Math.cos(a / 2), Math.sin(a / 2), Math.cos(b / 2), Math.sin(b / 2)];
  return [cx * cz, sx * cz, -sx * sz, cx * sz];
}

/** The point p turned by the quaternion q (w, x, y, z). */
export function turned([w, x, y, z], p) {
  const [tx, ty, tz] = [2 * (y * p[2] - z * p[1]), 2 * (z * p[0] - x * p[2]), 2 * (x * p[1] - y * p[0])];
  return [p[0] + w * tx + (y * tz - z * ty), p[1] + w * ty + (z * tx - x * tz), p[2] + w * tz + (x * ty - y * tx)];
}

/** Where a city is on the turned globe (radius 1), or null while it is on the far side. */
export function globeSpot(where, face, spin) {
  const p = turned(globeTurn(face, spin), globePoint(...city(where)));
  return p[1] > 0 ? null : p;
}

/** n points of the shortest way over the globe (radius 1) from a to b, raised in the middle. */
export function arc(a, b, n) {
  const p = globePoint(...city(a));
  const q = globePoint(...city(b));
  const d = Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]));
  const angle = Math.acos(d);
  if (angle < 1e-6 || Math.PI - angle < 1e-6) throw new Error("a route needs two different points that are not exactly opposite.");
  const s = Math.sin(angle);
  const out = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const k0 = Math.sin((1 - u) * angle) / s;
    const k1 = Math.sin(u * angle) / s;
    const up = 1 + (0.04 + (0.1 * angle) / Math.PI) * Math.sin(Math.PI * u);
    out.push([0, 1, 2].map((j) => (k0 * p[j] + k1 * q[j]) * up));
  }
  return out;
}

/** Where satellite number `index` (0 to 2) is at t, round a globe of radius 1 (it does not turn with the globe). */
export function satelliteAt(t, index) {
  const period = 20 + index * 6;
  const tilt = ([25, 55, 80][index % 3] * Math.PI) / 180;
  const node = (index * 120 * Math.PI) / 180;
  const a = (t * 2 * Math.PI) / period + index * 2.1;
  const x = 1.35 * Math.cos(a);
  let y = 1.35 * Math.sin(a);
  const z = y * Math.sin(tilt);
  y *= Math.cos(tilt);
  return [x * Math.cos(node) - y * Math.sin(node), x * Math.sin(node) + y * Math.cos(node), z];
}

/** The clouds on the globe: [latitude, longitude, size] each, size on a globe of radius 1. */
export function cloudSpots() {
  return Array.from({ length: 40 }, (_, i) => [-60 + (((i * 37 + 11) % 97) / 97) * 120, -180 + (((i * 61 + 5) % 113) / 113) * 360, 0.04 + ((i * 13 + 3) % 7) * 0.008]);
}
