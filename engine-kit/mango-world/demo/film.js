// Why a street floods in the rain: 20 s, 1080x1920. The kit's demo film: learn the technique from it, never its story.
//
// The film contract: DUR, LINES, EV and TEXTS exported; build(kit) makes the scene once; update(t, kit) sets the whole
// scene for the moment t, the same whatever was drawn before. The picture is simplified: a real drain has more parts.

export const DUR = 20.0;
export const LINES = { n01: 0.4, n02: 3.8, n03: 7.4, n04: 11.2, n05: 16.0 };
export const EV = [
  { t: 3.6, type: "whoosh" }, { t: 7.2, type: "whoosh" }, { t: 11.4, type: "thump" },
  { t: 13.2, type: "pop" }, { t: 16.4, type: "pop" }, { t: 18.2, type: "ding" },
];

const label = (id, text, t0, t1) => ({ id, text, style: "label", t0, t1 });

export const TEXTS = [
  label("drain", "Drain", 3.9, 7.2),
  label("pipe", "Storm pipe", 7.9, 11.0),
  label("rubbish", "Rubbish", 11.6, 15.4),
  label("simple", "Simplified", 7.9, 11.0),
];

const DRAIN = [-0.35, 0.25]; // the shaft under the grate: x from, x to
const PIPE_Z = -2.75;
const STATE = {};

const ease = (x) => {
  const k = Math.max(0, Math.min(1, x));
  return k * k * (3 - 2 * k);
};

/** How full the drain is: 0 empty, 1 over the street. Worked out from t alone. */
const level = (t) => ease((t - 11.6) / 3.6) * (1 - ease((t - 16.6) / 2.4));

// t, camera position, target. The camera eases from one to the next.
const SHOTS = [
  [0.0, [1.2, -17.0, 4.0], [0.2, 1.5, 0.3]], [3.4, [1.0, -15.0, 3.6], [0.1, 1.0, 0.2]],
  [4.4, [0.3, -7.8, 2.3], [-0.3, 0.6, 0.3]], [7.0, [0.2, -7.2, 2.1], [-0.2, 0.5, 0.2]],
  [8.2, [1.2, -10.5, -0.6], [1.0, 0.0, -1.6]], [10.9, [1.5, -10.0, -0.8], [1.2, 0.0, -1.7]],
  [11.8, [1.8, -7.4, -2.0], [1.7, 0.2, -2.5]], [13.0, [1.8, -7.0, -2.0], [1.7, 0.2, -2.5]],
  [14.4, [-0.2, -10.0, 2.2], [-0.1, 0.6, -0.2]], [15.8, [-0.2, -9.6, 2.1], [-0.1, 0.6, -0.1]],
  [17.0, [0.8, -10.0, 2.2], [0.5, 0.5, 0.4]], [20.0, [0.6, -9.4, 2.4], [0.0, 0.8, 0.2]],
];

function camera(t) {
  for (let i = 1; i < SHOTS.length; i++) {
    const [a, p, g] = SHOTS[i - 1];
    const [b, q, h] = SHOTS[i];
    if (t <= b) {
      const u = ease((t - a) / (b - a));
      const mix = (x, y) => x.map((v, k) => v + (y[k] - v) * u);
      return [mix(p, q), mix(g, h)];
    }
  }
  return SHOTS.at(-1).slice(1);
}

export async function build(kit) {
  const uniform = (low, high) => low + (high - low) * Math.random(); // the same on every page, in build
  await kit.place("city", { light: "rain", cut: 6 });
  // open ground: the shaft down from the street, and the pipe leading away to the right
  kit.ground(
    [["gravel", 0.5], ["soil", 1.4], ["clay", 1.6], ["rock", 2.5]],
    [[DRAIN[0], DRAIN[1], PIPE_Z - 0.35, 0.0], [DRAIN[1], 4.6, PIPE_Z - 0.35, PIPE_Z + 0.35]],
  );
  const concrete = kit.mat("drain_concrete", "A9A49A", { rough: 0.9 });
  const iron = kit.mat("grate_iron", "2B2F33", { rough: 0.5, metal: 0.6 });
  for (const z of [PIPE_Z - 0.35, PIPE_Z + 0.35]) kit.box("pipe_wall", DRAIN[1], 4.6, 0.02, 0.9, z - 0.05, z + 0.05, concrete, { bevel: 0.01 });
  for (const x of DRAIN) kit.box("shaft_wall", x - 0.05, x + 0.05, 0.02, 0.9, PIPE_Z + 0.35, -0.02, concrete, { bevel: 0.01 });
  for (let i = 0; i < 6; i++) {
    const x = DRAIN[0] + 0.04 + i * 0.1;
    kit.box("grate", x, x + 0.04, 0.05, 0.75, 0.0, 0.035, iron, { bevel: 0.008 });
  }

  // rubbish that settles in the pipe, then is pulled out
  const mats = ["D8432F", "F2B21F", "2E8B57", "F4F1EA", "5B6FA8"].map((c) => kit.mat(`rubbish_${c}`, c, { rough: 0.6 }));
  STATE.rubbish = Array.from({ length: 34 }, (_, i) => {
    const home = [1.9 + uniform(-0.28, 0.28), uniform(0.08, 0.5), PIPE_Z + uniform(-0.26, 0.2)];
    const s = uniform(0.07, 0.15);
    const ball = kit.ball("rubbish", home, [s, s * 0.8, s * uniform(0.5, 0.9)], mats[i % 5], { sub: 2 });
    return { ball, home, late: uniform(0.0, 0.5) };
  });

  // water: in the pipe, in the shaft, running into the grate, and over the street
  STATE.inPipe = kit.water(DRAIN[1], 1.7, 0.03, 0.85, PIPE_Z - 0.15, { waves: 0.03, deep: 0.2 });
  STATE.beyond = kit.water(2.15, 4.6, 0.03, 0.85, PIPE_Z - 0.18, { waves: 0.03, deep: 0.16 });
  STATE.shaft = kit.water(DRAIN[0] + 0.05, DRAIN[1] - 0.05, 0.03, 0.85, PIPE_Z, { waves: 0.015, deep: 0.35 });
  STATE.street = kit.water(-5.0, 5.0, 0.8, 5.2, -0.12, { waves: 0.012, deep: 0.02 });
  const blue = kit.mat("stream", "55B7E0", { rough: 0.1, alpha: 0.7 });
  STATE.drops = Array.from({ length: 14 }, () => kit.ball("drop", [0, 0, 0], [0.035, 0.035, 0.07], blue, { sub: 2 }));

  STATE.hero = await kit.person("hero", { outfit: "rain", at: [-1.5, 0.9, 0.0], turn: 20 });
  STATE.worker = await kit.person("worker", { at: [4.0, 1.0, 0.0], turn: -70 });
  STATE.shovel = await kit.add("shovel");
  STATE.cone = await kit.add("cone", { at: [-0.75, 0.45, 0.0] });
  await kit.add("auto", { at: [-3.4, 7.4, 0.02], turn: 90 });
  STATE.car = await kit.add("car", { colour: "3E8EC4" });

  kit.label("drain", -0.45, -0.35, { point: [DRAIN[0], 0.1, 0.02] });
  kit.label("pipe", 0.35, -0.55, { point: [2.6, 0.05, PIPE_Z + 0.35] });
  kit.label("rubbish", 0.35, -0.5, { point: [1.9, 0.05, PIPE_Z] });
  kit.label("simple", -0.55, -0.82);
}

export function update(t, kit) {
  const full = level(t);
  const clear = ease((t - 16.2) / 1.2);
  for (const { ball, home, late } of STATE.rubbish) {
    const arrive = ease((t - 10.4 - late) / 1.0);
    // it washes down the shaft and along the pipe, and is lifted out again at the end
    const up = ease((t - 16.2 - late) / 1.2);
    ball.position.set(home[0] - (1 - arrive) * 1.8 + up * 1.6, home[1], home[2] + up * 3.6);
    ball.visible = !(t < 10.4 + late || up > 0.98);
  }
  STATE.inPipe.set(t, { rise: full * 0.35 });
  STATE.beyond.set(t, { rise: 0.1 * clear });
  STATE.shaft.set(t, { rise: full * 2.7 });
  STATE.street.set(t, { rise: ease((full - 0.75) / 0.25) * 0.17 });
  STATE.drops.forEach((drop, i) => {
    const age = (t * 1.3 + i / 14) % 1;
    drop.position.set(-0.55 + 0.55 * Math.min(1.0, age * 2), 0.1 + (i % 3) * 0.2, 0.06 - Math.max(0.0, age - 0.5) * 4.4);
    drop.visible = t > 3.8 && t < 11.2;
  });

  STATE.hero.set(t, {
    moves: [[0.0, "think"], [3.8, "point"], [7.4, "stand"], [11.4, "shock"], [14.0, "think"], [18.2, "happy"]],
    mood: t < 3.8 || (t > 13.0 && t < 17.5) ? "worried" : t >= 11.4 && t <= 13.0 ? "shocked" : "happy",
    look: [0.0, 0.2, 0.0],
  });
  const digging = t >= 14.0 && t < 18.4;
  STATE.shovel.set({ show: digging });
  STATE.worker.set(t, {
    path: [[0.0, [4.0, 1.0, 0.0]], [14.2, [4.0, 1.0, 0.0]], [16.0, [0.85, 0.9, 0.0]]],
    moves: [[0.0, "stand"], [16.1, "dig"], [18.4, "wave"]],
    show: t >= 14.0,
    hold: digging ? STATE.shovel : null,
  });
  STATE.cone.set({ show: t >= 16.0 });
  const [at, rolled, turn] = kit.travel([[0.0, [-13.0, 3.9, 0.02]], [20.0, [15.0, 3.9, 0.02]]], t);
  STATE.car.set({ at, rolled, turn });

  const [position, target] = camera(t);
  kit.look(position, target);
}
