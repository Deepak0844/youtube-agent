// The data centre: the browser side of engine-kit/cartoon-world/shows/datacentre-demo.py, the same numbers.
export const DUR = 10;
export const EV = [];
export const LINES = {};
export const TEXTS = [
  { id: "racks", text: "Servers, rack after rack", style: "label", t0: 3.4, t1: 6 },
  { id: "bay", text: "One slides out", style: "label", t0: 7.6, t1: 9.8 },
];
const S = {};
const ramp = (t, a, b) => Math.max(0, Math.min(1, (t - a) / (b - a)));

export async function build(kit) {
  S.place = await kit.place("datacentre", { light: "dim" });
  S.server = await kit.computer({ form: "server", at: S.place.point("empty-bay") });
  S.man = await kit.person("hero", { at: [-0.4, 1.2, 0], turn: -25 });
  kit.label("racks", -0.4, 0.6, { point: S.place.point("door-rack") });
  const [x, y, z] = S.server.point("processor");
  kit.label("bay", -0.45, 0.45, { point: [x, y - 0.9, z] }); // where it stands once slid out
}

export function update(t, kit) {
  S.place.set(t, { busy: 0.1 + 0.9 * ramp(t, 0.5, 6), door: ramp(t, 3, 4.5) });
  S.server.set(t, { power: true, spun: t * 4, out: ramp(t, 6.5, 8), open: ramp(t, 8, 8.8), data: t >= 8.8 ? { "network-board": (t - 8.8) * 0.7 } : null, heat: 0.3 });
  S.man.set(t, { moves: [[0, "wave"], [3, "point"], [5, "stand"]], mood: "happy", look: t < 6 ? S.place.point("door-rack") : S.place.point("empty-bay") });
  if (t < 3) kit.look([0, -6.5, 1.7], [0, 4, 1.25]);
  else if (t < 6) kit.look([-0.3, -2.4, 1.6], [0.9, 2.6, 1.1]);
  else kit.look([0.3, -4.6, 1.9], [1.5, 0.1, 1.15]);
}
