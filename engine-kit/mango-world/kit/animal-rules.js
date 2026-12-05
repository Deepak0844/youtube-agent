// Pure rules for animals. Held equal to blender/kit/animal_rules.py by tests/unit/animals.test.ts.

export const PLACES = ["street", "village", "beach", "city"]; // where animals may be; in "home" only the dog
const WHERE = "Animals go in street, village, beach or city; only the dog goes in home.";
const FPS = 24;
const DEG = 180 / Math.PI;
const mod = (a, b) => ((a % b) + b) % b;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Which frame of a movement: by metres walked when given, else by time; looped or held at the end. */
export function animalFrame(frames, loops, seconds = null, metres = null, stride = null) {
  const f = metres !== null && metres !== undefined ? (metres / stride) * frames : Math.max(0, seconds) * FPS;
  return loops ? mod(f, frames) : Math.min(f, frames);
}

export const gait = (speed, runFrom) => (speed > runFrom ? "run" : "walk");

export function animalPlace(animal, place) {
  if (PLACES.includes(place) || (place === "home" && animal === "dog")) return null;
  throw new Error(`"${animal}" cannot be in ${place}. ${WHERE}`);
}

/** How tall the eyes are: shut in a blink, wide when alarmed. */
export function animalEye(t, seed, mood) {
  if (mood === "alarmed") return 1.15;
  return mod(t + seed, 4.1) < 0.12 ? 0.08 : 1;
}

/** Degrees to turn the head towards a point: side (round the upright, within 70) and up (within 35). */
export function animalLook(target, place, facing, scale, headZ) {
  const [dx, dy, dz] = [0, 1, 2].map((i) => target[i] - place[i]);
  const a = -facing / DEG;
  const x = (dx * Math.cos(a) - dy * Math.sin(a)) / scale;
  const y = (dx * Math.sin(a) + dy * Math.cos(a)) / scale;
  const z = dz / scale - headZ;
  return [clamp(Math.atan2(x, -y) * DEG, -70, 70) + 0, clamp(Math.atan2(z, Math.hypot(x, y)) * DEG, -35, 35) + 0];
}
