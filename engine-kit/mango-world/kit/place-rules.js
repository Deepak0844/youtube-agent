// Pure rules of the newer places, the same as engine-kit/blender/kit/place_rules.py (held equal by
// tests/unit/places.test.ts). Errors are plain Errors.

/** An amount from 0 to 1, never silently changed. */
export function amount(name, value) {
  if (!(value >= 0 && value <= 1)) throw new Error(`${name} must be from 0 to 1.`);
  return value;
}

const frac = (x) => x - Math.floor(x);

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
