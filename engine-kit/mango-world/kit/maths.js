// The movement rules of the Blender kit (engine-kit/blender/kit/cast.py, kit.py), as plain numbers. No three here:
// the tests read this file. Places are [x, y, z] in Blender's way: metres, Z up, front is -Y. Everything comes from t.

export const FADE = 0.25; // seconds from one movement into the next
export const MOVE_FPS = 24;
export const LOOPS = new Set(["stand", "walk", "run", "wave", "think", "carry", "dig", "hammer", "pump", "climb"]);
export const STRIDE = { walk: 1.2, run: 2.4 }; // metres for one round of the movement
export const RUN_FROM = 2.2; // metres a second: faster than this is running
const UPPER = ["spine", "chest", "neck", "head", "shoulder", "upperarm", "forearm", "hand"];

export class FilmError extends Error {}

const DEG = 180 / Math.PI;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const mod = (x, n) => ((x % n) + n) % n;
const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const far = (a, b) => Math.hypot(...minus(b, a));
const headingOf = (d) => Math.atan2(d[0], -d[1]) * DEG;

export const ease = (x) => {
  const k = clamp(x);
  return k * k * (3 - 2 * k);
};

export function pick(what, name, names) {
  if (!names.includes(name)) {
    throw new FilmError(`There is no ${what} "${name}". ${what[0].toUpperCase()}${what.slice(1)}s: ${names.join(", ")}.`);
  }
  return name;
}

/** Place, metres walked so far, speed and heading (degrees, or null when standing) at t. */
export function along(path, t) {
  if (t <= path[0][0]) return [[...path[0][1]], 0, 0, null];
  let done = 0;
  for (let i = 1; i < path.length; i++) {
    const [a, p] = path[i - 1];
    const [b, q] = path[i];
    const length = far(p, q);
    if (t < b) {
      if (length < 0.02) return [[...p], done, 0, null];
      // gets going and stops over 0.3 s, at an even speed between
      const span = b - a;
      const soft = Math.min(0.3, span / 2);
      const top = 1 / (span - soft);
      const x = t - a;
      const k = x < soft ? (top * x * x) / (2 * soft) : x < span - soft ? top * (x - soft / 2) : 1 - (top * (span - x) ** 2) / (2 * soft);
      const d = minus(q, p);
      return [[p[0] + d[0] * k, p[1] + d[1] * k, p[2] + d[2] * k], done + length * k, length / span, headingOf(d)];
    }
    done += length;
  }
  return [[...path[path.length - 1][1]], done, 0, null];
}

/** As kit.travel: [place, metres gone, heading in degrees]. Standing, it keeps the way it came, or the way it will go. */
export function travel(path, t) {
  let [place, metres, , heading] = along(path, t);
  if (heading === null) {
    const ways = [];
    for (let i = 1; i < path.length; i++) if (far(path[i - 1][1], path[i][1]) >= 0.02) ways.push([path[i][0], minus(path[i][1], path[i - 1][1])]);
    const came = ways.filter(([b]) => b <= t).pop();
    heading = headingOf(came ? came[1] : ways.length ? ways[0][1] : [0, -1, 0]);
  }
  return [place, metres, heading];
}

/** The movements that make the pose of a movement list at t: [{move, seconds into it, weight}], one or two. */
export function actingAt(moves, t) {
  let i = 0;
  moves.forEach(([a], k) => {
    if (a <= t) i = k;
  });
  const now = { move: moves[i][1], seconds: t - moves[i][0], weight: 1 };
  const w = ease((t - moves[i][0]) / FADE);
  if (i === 0 || w >= 1) return [now];
  return [{ move: moves[i - 1][1], seconds: t - moves[i - 1][0], weight: 1 - w }, { ...now, weight: w }];
}

/** How much somebody is on their way (0 to 1), fading in and out around each stretch. */
export function going(path, t) {
  let w = 0;
  for (let i = 1; i < path.length; i++) {
    const [a, p] = path[i - 1];
    const [b, q] = path[i];
    if (far(p, q) >= 0.02 && a <= t && t <= b + FADE) w = Math.max(w, Math.min(ease((t - a) / FADE), ease((b - t) / FADE + 0.2)));
  }
  return w;
}

/** The heading, turning over the first and last moments of each stretch, always the short way round. */
export function facing(path, t, rest) {
  const short = (from, to) => mod(to - from + 180, 360) - 180;
  let here = rest;
  for (let i = 1; i < path.length; i++) {
    const [a, p] = path[i - 1];
    const d = minus(path[i][1], p);
    const goal = Math.hypot(...d) >= 0.02 ? headingOf(d) : rest;
    here += short(here, goal) * ease((t - a) / FADE);
  }
  return here + short(here, rest) * ease((t - path[path.length - 1][0]) / FADE);
}

/** How tall the eyes are: shut in a blink, wide when shocked, low when tired. */
export function eyeHigh(t, seed, mood) {
  if (mood !== "shocked" && mod(t + seed, 3.4) < 0.13) return 0.08;
  return mood === "shocked" ? 1.13 : mood === "tired" ? 0.78 : 1;
}

export const seedOf = (name) => ([...name].reduce((s, c) => s + c.charCodeAt(0), 0) % 7) * 0.37;

/** A bone of the upper body. three takes the dots out of names, so only the start is compared. */
export const isUpper = (bone) => UPPER.some((u) => bone.startsWith(u));

/** How far, in degrees, to turn towards a point: side (round the upright) and up. */
export function lookAngles(target, place, facingDeg, scale) {
  const [dx, dy, dz] = minus(target, place);
  const a = -facingDeg / DEG;
  const x = (dx * Math.cos(a) - dy * Math.sin(a)) / scale;
  const y = (dx * Math.sin(a) + dy * Math.cos(a)) / scale;
  const z = dz / scale - 1.45;
  return { side: clamp(Math.atan2(x, -y) * DEG, -85, 85) + 0, up: clamp(Math.atan2(z, Math.hypot(x, y)) * DEG, -40, 40) + 0 };
}
