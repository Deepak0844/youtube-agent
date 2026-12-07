// The movement rules of the Blender kit (engine-kit/blender/kit/cast.py, kit.py), as plain numbers. No three here:
// the tests read this file. Places are [x, y, z] in Blender's way: metres, Z up, front is -Y. Everything comes from t.

export const FADE = 0.25; // seconds from one movement into the next
export const MOVE_FPS = 24;
export const LOOPS = new Set(["stand", "walk", "run", "wave", "think", "carry", "dig", "hammer", "pump", "climb", "swim", "float"]);
export const IN_WATER = new Set(["swim", "float"]); // on a path these keep their own legs: a swimmer does not walk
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

// ---------------- what the film page does with film.js ----------------
const define = Object.defineProperty; // kept before any film code can swap it

/** Properties a film cannot write or redefine; each reads the page's own value. */
export function locked(target, values) {
  for (const [name, get] of Object.entries(values)) define(target, name, { get, configurable: false, enumerable: true });
}

const number = (x) => typeof x === "number" && Number.isFinite(x);
const need = (ok, message) => {
  if (!ok) throw new FilmError(message);
};

/** film.js's exports, checked; DUR, LINES, EV and TEXTS come back as plain copies. */
export function checkFilm(film) {
  for (const name of ["DUR", "LINES", "EV", "TEXTS", "build", "update"]) need(name in film, `film.js must export ${name}`);
  for (const name of ["build", "update"]) need(typeof film[name] === "function", `film.js must export ${name} as a function`);
  const [DUR, LINES, EV, TEXTS] = JSON.parse(JSON.stringify([film.DUR, film.LINES, film.EV, film.TEXTS]));
  need(number(DUR) && DUR > 0 && DUR <= 120, "DUR is the film's seconds: more than 0 and at most 120.");
  need(LINES && typeof LINES === "object" && Object.values(LINES).every(number), "LINES says the second each voice line starts: { n01: 0.4 }.");
  need(Array.isArray(EV) && EV.every((e) => number(e?.t) && typeof e.type === "string"), 'Every EV item needs a number t and a type, such as { t: 3.2, type: "pop" }.');
  need(Array.isArray(TEXTS) && TEXTS.every((x) => typeof x?.id === "string" && typeof x.text === "string" && number(x.t0) && number(x.t1)), "Every TEXTS item needs id, text, t0 and t1.");
  return { DUR, LINES, EV, TEXTS };
}

/** The film's one list of moments: its sounds, when each voice line starts, and when each text shows. */
export function filmEvents({ EV, LINES, TEXTS }) {
  return [
    ...EV,
    ...Object.entries(LINES).map(([id, t]) => ({ t, type: "line", id })),
    ...TEXTS.map(({ id, text, style, t0, t1 }) => ({ t: t0, t1, type: "text", id, text, style })),
  ].sort((a, b) => a.t - b.t);
}

// ---------------- a film in another language ----------------
// The app makes the same film again in another language: the pictures stay, and its time moves to the new voice. warp.json
// lists [newSeconds, oldSeconds] pairs; film.js and its update(t, kit) only ever see old seconds.

const WARP_FORM = "warp.json is { anchors: [[newSeconds, oldSeconds], ...] }: at least two pairs, both ascending, at most 400.";
const finite = (x) => typeof x === "number" && Number.isFinite(x);

/** The anchors of a warp.json, or an error that says the form. */
export function checkWarp(raw) {
  const a = raw?.anchors;
  const ok = Array.isArray(a) && a.length >= 2 && a.length <= 400 && a.every((p) => Array.isArray(p) && p.length === 2 && p.every(finite)) && a.every((p, i) => i === 0 || (p[0] > a[i - 1][0] && p[1] > a[i - 1][1]));
  need(ok, WARP_FORM);
  return a.map(([n, o]) => [n, o]);
}

/** Time in the new voice to time in the film, and back: straight lines between the anchors, the same pace beyond them. No anchors: no change. */
export function warpMap(anchors) {
  const map = (t, from, to) => {
    if (anchors.length === 0) return t;
    let i = 1;
    while (i < anchors.length - 1 && t > anchors[i][from]) i++;
    if (anchors.length === 1 || t < anchors[0][from]) return anchors[0][to] + (t - anchors[0][from]);
    if (t > anchors.at(-1)[from]) return anchors.at(-1)[to] + (t - anchors.at(-1)[from]);
    const [a0, b0] = [anchors[i - 1][from], anchors[i][from]];
    return anchors[i - 1][to] + ((t - a0) / (b0 - a0)) * (anchors[i][to] - anchors[i - 1][to]);
  };
  return { toOld: (t) => map(t, 0, 1), toNew: (t) => map(t, 1, 0) };
}

/** The film's texts with the words of a language version put on the texts of the same id. Anything else in it is ignored. */
export function applyLabels(texts, labels) {
  if (!labels || typeof labels !== "object") return texts;
  return texts.map((x) => (typeof labels[x.id] === "string" && labels[x.id].trim() && labels[x.id].length <= 200 ? { ...x, text: labels[x.id].trim(), translated: true } : x));
}

/** "RRGGBB", or an error that says the form. */
export function hex(colour) {
  need(/^[0-9a-fA-F]{6}$/.test(colour), `colour is six letters and digits, such as "E8472F", not "${colour}".`);
  return `#${colour}`;
}

// ---------------- tubes ----------------
const plus = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a, otherwise) => {
  const l = Math.hypot(...a);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : otherwise;
};

/**
 * A pipe's line with its corners rounded into elbows. bend: how far before a corner the curve starts (less where a
 * stretch is short). joints: [place, direction] at both ends and where each elbow starts and stops.
 */
export function elbows(points, bend) {
  need(points.length >= 2, "A pipe needs at least two points.");
  const way = (a, b) => unit(plus(b, a, -1), [0, 0, 1]);
  const line = [points[0]];
  const joints = [[points[0], way(points[0], points[1])]];
  for (let i = 1; i < points.length - 1; i++) {
    const [p, c, n] = [points[i - 1], points[i], points[i + 1]];
    const [into, out] = [way(p, c), way(c, n)];
    const k = Math.min(bend, Math.hypot(...plus(c, p, -1)) / 2, Math.hypot(...plus(n, c, -1)) / 2);
    const [from, to] = [plus(c, into, -k), plus(c, out, k)];
    for (let j = 0; j <= 8; j++) {
      const u = j / 8;
      line.push([0, 1, 2].map((a) => (1 - u) ** 2 * from[a] + 2 * u * (1 - u) * c[a] + u ** 2 * to[a]));
    }
    joints.push([from, into], [to, out]);
  }
  line.push(points.at(-1));
  joints.push([points.at(-1), way(points.at(-2), points.at(-1))]);
  return { line, joints };
}

/** How far along a line each of its points is. */
export function lengths(line) {
  const at = [0];
  for (let i = 1; i < line.length; i++) at.push(at[i - 1] + Math.hypot(...plus(line[i], line[i - 1], -1)));
  return at;
}

/** The first amount (0 to 1) of a line, always as the same number of points, evenly spaced. */
export function partOf(line, amount, count) {
  const at = lengths(line);
  const end = at.at(-1) * Math.max(0.001, Math.min(1, amount));
  let i = 1;
  return Array.from({ length: count }, (_, n) => {
    const d = (end * n) / (count - 1);
    while (i < line.length - 1 && at[i] < d) i++;
    const u = Math.min(1, (d - at[i - 1]) / (at[i] - at[i - 1] || 1));
    return plus(line[i - 1], plus(line[i], line[i - 1], -1), u);
  });
}

/** The rings of points round a line, one at each of its points, mitred at the corners: [[{point, normal}]]. */
export function tubeRings(points, radius, sides) {
  const ways = []; // of each stretch; two points in one place keep the way before
  for (let i = 1; i < points.length; i++) ways.push(unit(minus(points[i], points[i - 1]), ways[i - 2] ?? [0, 0, 1]));
  let side = unit(cross(ways[0], Math.abs(ways[0][2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]), [1, 0, 0]);
  return points.map((p, i) => {
    const way = ways[Math.max(0, i - 1)];
    const next = ways[Math.min(i, ways.length - 1)];
    const normals = Array.from({ length: sides }, (_, j) => {
      const a = (j / sides) * Math.PI * 2;
      return plus(plus([0, 0, 0], side, Math.cos(a)), cross(way, side), Math.sin(a));
    });
    const cut = unit(plus(way, next), way); // the plane that halves the corner
    const slope = Math.max(0.25, dot(way, cut)); // a corner that nearly doubles back does not run away
    const r = Array.isArray(radius) ? radius[i] : radius;
    const ring = normals.map((normal) => ({ point: plus(plus(p, normal, r), way, -(r * dot(normal, cut)) / slope), normal }));
    // carried round the corner: mirrored in the plane across the two ways, so the tube does not twist
    const turn = unit(minus(next, way), null);
    if (turn) side = unit(plus(side, turn, -2 * dot(side, turn)), side);
    side = unit(plus(side, next, -dot(side, next)), side);
    return ring;
  });
}

// ---------------- chance ----------------
/** Chance with a seed (a number or a word): the same ground and cracks on every page. */
export function random(seed) {
  let a = 2166136261;
  for (const c of String(seed)) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    uniform: (low, high) => low + (high - low) * next(),
    choice: (list) => list[Math.floor(next() * list.length)],
    shuffle: (list) => {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
    },
  };
}

// ---------------- the cut-open ground (World.ground) ----------------
const BELOW = 30; // the lowest layer goes on this far past the cut, so a camera standing back never sees under the ground

export function needGround(place) {
  need(place?.cut, "kit.ground needs a kit.place(..., { cut: metres }) before it.");
}

/** The layers to draw: the film's own, or the place's, whose last one reaches down to the cut. */
export function groundLayers(spec, cut, layers) {
  const out = layers ? [...layers] : spec.layers.map((l) => [...l]);
  if (!layers) {
    const above = out.slice(0, -1).reduce((sum, [, thick]) => sum + thick, 0);
    out[out.length - 1][1] = Math.max(1, cut - above);
  }
  for (const [kind] of out) pick("ground layer", kind, Object.keys(spec.stones));
  return out;
}

/**
 * The open face, layer by layer: [{kind, top, low, thick, edge, quads}], quads as four [x, z] corners (bottom left,
 * bottom right, top right, top left). holes: [x0, x1, z0, z1] left open. top(x) is the height of the surface.
 */
export function faceQuads(layers, holes, half, top = () => 0, sink = 0) {
  const step = 0.2;
  const round = (x) => Math.round(x * 1e4) / 1e4;
  const cuts = [
    ...new Set([...Array.from({ length: Math.floor((2 * half) / step + 1e-9) + 1 }, (_, i) => round(-half + i * step)), ...holes.flatMap((h) => [h[0], h[1]])]),
  ].sort((a, b) => a - b);
  const edge = (x, k) => (k === 0 ? top(x) : top(x) + 0.15 * Math.sin(x * 0.75 + k * 2.1) + 0.08 * Math.sin(x * 1.9 + k) + 0.04 * Math.sin(x * 4.3 + k * 1.7));
  let depth = 0;
  return layers.map(([kind, own], k) => {
    const last = k === layers.length - 1;
    const upper = -depth;
    const low = -(depth + own) - (last ? sink + 4 : 0);
    const thick = own + (last ? 4 : 0); // stones go on a little way into the extra ground
    const floor = last ? low - BELOW + 4 : low;
    const quads = [];
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1];
      const b = cuts[i];
      const m = (a + b) / 2;
      let spans = [[floor + (last ? 0 : edge(m, k + 1)), upper + edge(m, k)]];
      for (const [x0, x1, z0, z1] of holes) {
        if (x0 <= m && m <= x1) {
          spans = spans.flatMap(([lo, hi]) => [[lo, Math.min(hi, z0)], [Math.max(lo, z1), hi]].filter(([from, to]) => to - from > 1e-3));
        }
      }
      for (const [lo, hi] of spans) {
        // at a layer's own edge the height follows the wave at both sides of the strip
        const [za, zb] = Math.abs(hi - (upper + edge(m, k))) < 1e-6 ? [upper + edge(a, k), upper + edge(b, k)] : [hi, hi];
        const [ya, yb] = !last && Math.abs(lo - (low + edge(m, k + 1))) < 1e-6 ? [low + edge(a, k + 1), low + edge(b, k + 1)] : [lo, lo];
        quads.push([[a, ya], [b, yb], [b, zb], [a, za]]);
      }
    }
    depth += thick;
    return { kind, top: upper, low, thick, last, edge: (x) => upper + edge(x, k), quads };
  });
}

// ---------------- the borewell (borewell.py) ----------------
export function checkBorewell(place, { deep, width, layers, well }) {
  need(place?.cut, "kit.borewell needs a kit.place(..., { cut: metres }) before it.");
  const { cut, size, around } = place;
  need(deep >= 1 && deep <= cut - 0.2, `kit.borewell: deep must be from 1 to ${(cut - 0.2).toFixed(1)} here (the cut shows ${cut} m).`);
  need(around.every((v) => v === 0) && size === 1, "kit.borewell works in a place with the default around and size.");
  need(width >= 0.4 && width <= 0.9, "kit.borewell: width must be from 0.4 to 0.9.");
  need(layers.reduce((sum, [, thick]) => sum + thick, 0) >= deep, "kit.borewell: the layers together must be at least as thick as deep.");
  if (!well) return;
  const [wide, dug] = well;
  const most = Math.min(3.5, deep - 0.2);
  need(
    width + 0.3 <= wide && wide <= 2.4 && dug >= 0.3 && dug <= most,
    `kit.borewell: well is [wide, deep]: wide from ${(width + 0.3).toFixed(1)} to 2.4, deep from 0.3 to ${most.toFixed(1)}.`,
  );
}

export function needDugWell(dug) {
  need(dug, "hole.well needs kit.borewell({ well: [wide, deep] }).");
}

/** Which of a borewell's parts this update asked for; the others are put away. */
export class Parts {
  used = new Set();
  use(key) {
    this.used.add(key);
  }
  settle(keys, hide) {
    for (const key of keys) if (!this.used.has(key)) hide(key);
    this.used.clear();
  }
}

/**
 * Where water stands, in metres below ground: [in the dug well, in the narrow hole], each {top, bottom, surface} or null.
 * depth: drilled so far; dug: how deep the dug well is now; water and wellLevel: where each was asked to stand, or null.
 */
export function wellWater({ depth, water, dug, wellLevel }) {
  const inWell = wellLevel === null || wellLevel === undefined || wellLevel >= dug - 0.02 ? null : Math.max(0, wellLevel);
  const level = water === null || water === undefined || water >= depth - 0.02 ? null : Math.max(0, water);
  // under the dug well the narrow hole holds its own water
  const low = level === null || (dug && depth <= dug + 0.02) ? null : Math.max(level, dug);
  const span = (top, bottom, surface) => (top === null || bottom - top < 0.02 ? null : { top, bottom, surface });
  return [span(inWell, dug, inWell), span(low, depth, low !== null && (!dug || level > dug) ? level : null)];
}

// ---------------- what things can do (cast.Thing) ----------------
const those = (objects, has) => Object.keys(objects).filter((name) => has(objects[name])).join(", ");

export function needAble(objects, name, what) {
  const key = { open: "opens", reach: "reaches" }[what];
  need(objects[name][key], `"${name}" cannot ${what}. Objects that can: ${those(objects, (e) => e[key])}.`);
}

export function needHeld(objects, name) {
  need("held" in objects[name], `"${name}" cannot be held. Objects that can: ${those(objects, (e) => "held" in e)}.`);
}

export function needSpout(objects, name) {
  need("spout" in objects[name], `"${name}" has no spout. Objects that have one: ${those(objects, (e) => "spout" in e)}.`);
}

export function needStand(objects, name) {
  need("stand" in objects[name], `"${name}" has no stand. Objects that have one: ${those(objects, (e) => "stand" in e)}.`);
}

/** A hand pump's handle at t, 1 up and 0 down, in step with the "pump" move that begins at start. */
export function stroke(t, start = 0) {
  return 0.5 + 0.5 * Math.cos((Math.PI * 2 * Math.max(0, t - start)) / 1.5);
}

/** Where a point of a part goes when the part turns by degrees about the axis ("x", "y" or "z") through the hinge. */
export function swingPoint(point, hinge, axis, degrees) {
  const i = "xyz".indexOf(axis);
  const [j, k] = [(i + 1) % 3, (i + 2) % 3];
  const [c, s] = [Math.cos(degrees / DEG), Math.sin(degrees / DEG)];
  const d = minus(point, hinge);
  const out = [...d];
  out[j] = d[j] * c - d[k] * s;
  out[k] = d[j] * s + d[k] * c;
  return [hinge[0] + out[0], hinge[1] + out[1], hinge[2] + out[2]];
}

// ---------------- captions and labels (overlay.js draws them) ----------------
// Sizes are pixels of the 1080x1920 layout; places run from -1 to 1 across and up, as in kit.caption and kit.label.

/** How wide a card that stands x across may be. Translated words are often longer, so they wrap onto more lines to fit it. */
export function roomAt(x) {
  return Math.min(960, Math.floor((0.97 - Math.abs(x)) * 1080));
}

/** A film card's half sizes, once it may stand at (x, y). */
export function cardAt(texts, placed, id, { w, h }, x, y) {
  need(texts.some((t) => t.id === id), `"${id}" is not in TEXTS: list every text there.`);
  need(!placed.has(id), `"${id}" is placed twice: place each text once in build().`);
  const half = { w: w / 1080, h: h / 1920 };
  need(!(half.w > 0.94 || Math.abs(x) + half.w > 0.97 || Math.abs(y) + half.h > 0.97), `"${id}" does not fit the picture there: shorten it or move it towards the middle.`);
  return half;
}

export function cardTall(id, h) {
  need(h <= 400, `Caption "${id}" is too long: shorten it.`);
}

export function allPlaced(texts, placed) {
  const missing = texts.map((t) => t.id).filter((id) => !placed.has(id));
  need(!missing.length, `These TEXTS are never placed with kit.caption or kit.label: ${missing.slice(0, 8).join(", ")}.`);
}

/** The size of a word caption, which is one line: widthAt(px) says how wide its card is. As helper/blender/captions.ts. */
export function wordPx(widthAt) {
  const width = widthAt(84);
  if (width <= 960) return 84;
  const px = Math.max(60, Math.floor((84 * 960) / width));
  const now = widthAt(px);
  return now > 1000 ? Math.floor((px * 1000) / now) : px;
}

/** True when a head (its middle, and half its height) is behind a card of half sizes w, h in the middle at height y. */
export function faceBehind(heads, w, h, y) {
  return heads.some((f) => Math.abs(f.x) < w + (f.reach * 1920) / 1080 && Math.abs(f.y - y) < h + f.reach);
}

// ---------------- places ----------------
/** What kit.place refuses, in the words of the Blender kit (world.make). */
export function checkPlace(name, size, cut) {
  need(!(name === "home" && cut), '"home" is a room and has no open ground: leave out cut, or use street, village, beach or city.');
  need(!cut || ["home", "street", "village", "beach", "city"].includes(name), `"${name}" has no open ground: leave out cut, or use street, village, beach or city.`);
  need(size > 0 && cut >= 0, "kit.place needs a size above 0 and a cut of 0 or more.");
}

// ---------------- the sea (world.shore, sand_height and Sea) ----------------
export const SEA = -0.25; // its level; the dry sand at the front is at 0
const clip = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

/** How far along x the dry sand goes: the coast turns away to the left, so the sea fills the view behind. */
export function shore(y) {
  return 1.8 - 0.02 * Math.max(y, 0) ** 1.6;
}

export function sandHeight(x, y) {
  const d = Math.max(x - shore(y) + 2.2, 0);
  const dune = 0.5 * clip((shore(y) - x - 7) / 8) ** 2;
  return dune - 3 * (1 - Math.exp(-((d / 4.5) ** 1.6)));
}

/** The water at (x, y) and time t: its height z, how far up its crest it is, and how deep it stands over the sand. */
export function seaWave(x, y, t) {
  const s = x - shore(y) + 1.2; // metres out from the edge of the water
  const sand = sandHeight(x, y);
  const still = Math.max(SEA - sand, 0);
  const calm = Math.exp(-((Math.max(y, 0) / 26) ** 2)) * Math.exp(-((Math.max(x, 0) / 26) ** 2));
  const turn = 1.6 * s + 1.7 * t + 0.5 * Math.sin(0.22 * y) + 0.25 * Math.sin(0.61 * y + 0.4 * t);
  const crest = (0.5 + 0.5 * Math.sin(turn)) ** 3; // sharp tops, long flat valleys
  const tall = 0.26 * clip(still / 0.5) * calm;
  const swash = 0.055 * Math.sin(1.5 * t + 0.5 * Math.sin(0.22 * y) - 0.6) * Math.exp(-(Math.max(s, 0) / 2));
  const small = 0.018 * calm * Math.sin(2.7 * y + 1.9 * t + 1.1 * s);
  const z = SEA + tall * (crest - 0.31) + swash + small;
  const deep = z - sand;
  const edge = deep > -0.05 ? clip(1 - deep / 0.075) : 0;
  const breaking = clip((crest - 0.62) / 0.3) * clip(still / 0.15) * clip((1.9 - still) / 0.8) * calm;
  const caps = 0.42 * clip((crest - 0.8) / 0.2) * clip(still) * calm;
  return { z, crest, sand, deep, foam: clip(Math.max(edge, 0.85 * breaking, caps)) };
}

/** Where car i of n is along the city's flyover (world.Traffic): they cross 84 m, one after the other, for ever. */
export function trafficX(i, n, speed, flip, t) {
  const far = 84;
  const along = flip + (i * far) / n + 3.7 * (i % 2) + speed * t;
  return (((along % far) + far) % far) - far / 2;
}

/** Home water draws the ground itself: it cannot share it with kit.ground or kit.borewell, in either order. Returns the new owner. */
export function takeGround(by, who) {
  const other = Boolean(by) && by !== who;
  need(!(other && (who === "water" || by === "water")), "kit.waterHome draws the ground itself: use no kit.borewell or kit.ground with it.");
  need(!(who === "water" && by === "water"), "kit.waterHome is in a film once.");
  return who;
}

export function checkWaterHome(place) {
  need(place?.cut >= 2, "kit.waterHome needs a kit.place(..., { cut: 2 }) or more before it.");
  need(place.around.every((v) => v === 0) && place.size === 1, "kit.waterHome works in a place with the default around and size.");
}
