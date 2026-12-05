// Home water, cut open: the browser side of engine-kit/cartoon-world/shows/water-home.py, the same numbers.
export const DUR = 12;
export const EV = [];
export const LINES = {};
export const TEXTS = [
  { id: "tank", text: "Roof tank", style: "label", t0: 1.0, t1: 6.0 },
  { id: "tap", text: "Kitchen tap", style: "label", t0: 7.0, t1: 11.5 },
];
const S = {};
const ramp = (t, a, b) => Math.max(0, Math.min(1, (t - a) / (b - a)));

export async function build(kit) {
  await kit.place("street", { light: "sunny", cut: 3 });
  S.water = await kit.waterHome({ x: 0 });
  S.man = await kit.person("hero", { at: [2.4, 0.45, 0], turn: -30 });
  kit.label("tank", 0.42, 0.78, { point: S.water.point("tank") });
  kit.label("tap", 0.45, 0.25, { point: S.water.point("tap") });
}

export function update(t, kit) {
  const w = S.water;
  const tank = 0.15 + 0.85 * ramp(t, 0.5, 5.5);
  w.set(t, { sump: 0.9 - 0.3 * ramp(t, 0.5, 5.5), tank, pump: t < 6, tap: ramp(t, 7, 7.6), mark: t >= 1 && t < 6 ? "tank" : t >= 7 && t < 11.5 ? "tap" : null });
  S.man.set(t, { moves: [[0, "stand"], [7, "point"], [8, "stand"]], look: t < 6.5 ? w.point("tank") : w.point("tap") });
  if (t < 6.5) kit.look([0.6, -11.5, 2.4], [0.4, 0.4, 1.45]);
  else kit.look([0.9, -4.6, 1.3], [0.7, 0.4, 0.6]);
}
