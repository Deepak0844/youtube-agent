// Pure rules of the ready cut-open pieces, the same as engine-kit/blender/kit/piece_rules.py (held equal by
// tests/unit/pieces-rules.test.ts). Errors are plain Errors; the piece classes throw them again as film errors.

/** A level or amount from 0 to 1, never silently changed. */
export function amount(name, value) {
  if (typeof value !== "number" || !(value >= 0 && value <= 1)) throw new Error(`${name} must be a number from 0 to 1.`);
  return value;
}

/** Where a part is follows t, so after the first frame a film sets the piece before asking (frames come in any order). */
export function ready(piece, wasSet, drawn) {
  if (drawn && !wasSet) throw new Error(`Call .set(t, ...) on ${piece} in update before .point(...): its parts move with t.`);
  return true;
}

export function known(piece, parts, name) {
  if (!parts.includes(name)) throw new Error(`"${name}" is not a part of ${piece}. Parts: ${parts.join(", ")}.`);
  return name;
}

export function placed(point, at, scale) {
  return point.map((p, i) => at[i] + p * scale);
}

/** What flows in home water now. The float switches the pump off when the tank is full; a dry sump stops it too. */
export function waterState({ sump, tank, pump, tap, rising = null, falling = null, drain = null }) {
  amount("sump", sump);
  amount("tank", tank);
  amount("tap", tap);
  for (const [name, v] of [["rising", rising], ["falling", falling], ["drain", drain]]) if (v !== null && v !== undefined) amount(name, v);
  const on = Boolean(pump) && sump > 0.05 && tank < 1;
  const r = rising ?? (on ? 1 : 0);
  const f = falling ?? (tank > 0 ? 1 : 0);
  const t = tank > 0 && f >= 1 ? tap : 0;
  const d = t === 0 ? 0 : (drain ?? t);
  return { pump: on, rising: r, falling: f, tap: t, drain: d };
}

export const FLOW = 0.9; // metres a second at full flow

const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

export function pathLength(points) {
  let sum = 0;
  for (let i = 1; i < points.length; i++) sum += dist(points[i - 1], points[i]);
  return sum;
}

/** The point s metres along a path of straight runs, held at its ends. */
export function atDistance(points, s) {
  let left = Math.max(0, s);
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const d = dist(a, b);
    if (left <= d && d > 0) return a.map((v, k) => v + ((b[k] - v) * left) / d);
    left -= d;
  }
  return [...points.at(-1)];
}

/**
 * n bright streaks on a path at t, each [point, unit direction]: they move at FLOW metres a second, from its start to
 * its end. The speed never follows an amount: an amount that changes over time would make them race.
 */
export function beads(points, t, n) {
  const length = pathLength(points);
  return Array.from({ length: n }, (_, k) => {
    const s = (((t * FLOW + (k * length) / n) % length) + length) % length;
    let a = atDistance(points, s);
    let b = atDistance(points, Math.min(s + 0.01, length));
    if (dist(a, b) === 0) [a, b] = [atDistance(points, s - 0.01), atDistance(points, s)];
    const d = dist(a, b);
    return [atDistance(points, s), b.map((v, i) => (v - a[i]) / d)];
  });
}

export const COMPUTER_PATHS = ["network-board", "storage-memory", "memory-processor", "processor-network"];

/** What a computer shows now. Off: the fan stands, no data moves, nothing is hot. */
export function computerState({ form, open = 0, power = false, spun = 0, data = null, heat = 0, out = 0 }) {
  if (form !== "desktop" && form !== "server") throw new Error(`computer form is "desktop" or "server", not "${form}".`);
  if (out && form !== "server") throw new Error("only a server slides out: leave out out=.");
  amount("open", open);
  amount("heat", heat);
  amount("out", out);
  const paths = { ...(data ?? {}) };
  for (const path of Object.keys(paths)) {
    if (!COMPUTER_PATHS.includes(path)) throw new Error(`"${path}" is not a path of the computer. Paths: ${COMPUTER_PATHS.join(", ")}.`);
  }
  if (!power) return { open, fan: 0, data: {}, heat: 0, out };
  return { open, fan: (((spun * 360) % 360) + 360) % 360, data: paths, heat, out };
}

export const ENGINE_OFFSETS = { 1: 0, 2: 540, 3: 180, 4: 360 }; // crank degrees each cylinder runs behind cylinder 1: fires 1, 3, 4, 2

/** How high the piston pin stands over the crank's middle, for a crank radius r and a rod l. 0 degrees: at the top. */
export function piston(angle, r, l) {
  const a = (angle * Math.PI) / 180;
  return r * Math.cos(a) + Math.sqrt(l * l - (r * Math.sin(a)) ** 2);
}

export function pistonOf(angle, cylinder, r, l) {
  return piston(angle - ENGINE_OFFSETS[cylinder], r, l);
}

/**
 * The stroke of one cylinder and how far its valves are open and its plug sparks, 0 to 1. Angles wrap every 720: 0 is
 * the piston at the top with intake starting; intake, compression, power and exhaust take 180 each.
 */
export function engineState(angle, cylinder = 1) {
  if (!Object.hasOwn(ENGINE_OFFSETS, cylinder)) throw new Error("an engine has cylinders 1 to 4.");
  const a = ((((angle - ENGINE_OFFSETS[cylinder]) % 720) + 720) % 720);
  const phase = ["intake", "compression", "power", "exhaust"][Math.floor(a / 180)];
  return { phase, intake: a < 180 ? Math.sin((Math.PI * a) / 180) : 0, exhaust: a >= 540 ? Math.sin((Math.PI * (a - 540)) / 180) : 0, spark: a >= 360 && a < 390 ? 1 - (a - 360) / 30 : 0 };
}
