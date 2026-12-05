// Pure rules for animals. Held equal to blender/kit/animal_rules.py by tests/unit/animals.test.ts.

export const PLACES = ["street", "village", "beach", "city"]; // where animals may be; in "home" only the dog
const WHERE = "Animals go in street, village, beach or city; only the dog goes in home.";
const FPS = 24;
const FADE = 0.25; // seconds from one movement into the next, as for people
const DEG = 180 / Math.PI;
const mod = (a, b) => ((a % b) + b) % b;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Which frame of a movement: by metres walked when given, else by time; looped or held at the end. */
export function animalFrame(frames, loops, seconds = null, metres = null, stride = null) {
  const f = metres !== null && metres !== undefined ? (metres / stride) * frames : Math.max(0, seconds) * FPS;
  return loops ? mod(f, frames) : Math.min(f, frames);
}

const ease = (x) => {
  const k = clamp(x, 0, 1);
  return k * k * (3 - 2 * k);
};

/**
 * How much it is on its way (0 to 1). Stretches that follow on without a stop are one walk, so the legs never fade
 * towards standing at a corner while the body still moves: that would slide the planted feet.
 */
export function animalGoing(path, t) {
  let w = 0;
  let run = null;
  for (let i = 1; i < path.length; i++) {
    const [a, p] = path[i - 1];
    const [b, q] = path[i];
    if (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) >= 0.02) run = run && run[1] === a ? [run[0], b] : [a, b];
    else run = null;
    if (run && run[0] <= t && t <= run[1] + FADE) w = Math.max(w, Math.min(ease((t - run[0]) / FADE), ease((run[1] - t) / FADE + 0.2)));
  }
  return w;
}

/** Walk or run: by the speed of an animal of the library's size, as its legs go by metres / scale. */
export const gait = (speed, runFrom, scale = 1) => (speed / scale > runFrom ? "run" : "walk");

/** A film's moves by time; two at the same time keep the order given (the later one is the one that shows). */
export const animalMoves = (moves) => [...(moves ?? [[0, "stand"]])].sort((a, b) => a[0] - b[0]);

/** What set() cannot follow, refused in words before it turns into a crash. */
export function animalCheck(path, look) {
  if (path !== null && path !== undefined && path.length === 0) throw new Error("An animal's path needs at least one [seconds, [x, y, z]].");
  if (look !== null && look !== undefined && !(look.length === 3 && look.every((v) => typeof v === "number"))) throw new Error("An animal's look is a point [x, y, z].");
  return null;
}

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
