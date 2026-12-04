// The street look test for the browser kit. film.py draws the same shot from the same shot.json.
const S = await (await fetch("shot.json")).json();
const light = new URLSearchParams(location.search).get("light") ?? "sunny";

export const DUR = S.dur;
export const LINES = {};
export const EV = [];
export const TEXTS = [];
const made = {};

function camera(kit, t) {
  const keys = S.camera;
  let i = 0;
  keys.forEach((k, n) => {
    if (k[0] <= t) i = n;
  });
  const a = keys[i];
  const b = keys[Math.min(i + 1, keys.length - 1)];
  const w = b[0] > a[0] ? kit.ease((t - a[0]) / (b[0] - a[0])) : 0;
  const mix = (p, q) => p.map((x, n) => x + (q[n] - x) * w);
  return [mix(a[1], b[1]), mix(a[2], b[2]), a[3] + (b[3] - a[3]) * w];
}

export async function build(kit) {
  await kit.place(S.place, { light, cut: S.cut });
  kit.ground(S.layers, S.holes);
  const [x0, x1, y0, y1, z] = S.water.box;
  made.water = kit.water(x0, x1, y0, y1, z, { waves: S.water.waves, deep: S.water.deep });
  made.hero = await kit.person("hero");
  made.auto = await kit.add("auto", { colour: S.auto.colour });
}

export function update(t, kit) {
  const [position, target, blur] = camera(kit, t);
  kit.look(position, target, blur);
  const h = S.hero;
  const mood = h.moods.filter(([at]) => at <= t).pop()[1];
  const looking = t >= h.looks[0] && t < h.looks[1];
  made.hero.set(t, { path: h.path, moves: h.moves, mood, look: looking ? position : undefined });
  const [at, rolled, turn] = kit.travel(S.auto.path, t);
  made.auto.set({ at, rolled, turn });
  made.water.set(t);
}
