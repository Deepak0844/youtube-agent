// The Earth from space: the browser side of engine-kit/cartoon-world/shows/space-demo.py, the same numbers.
export const DUR = 10;
export const EV = [];
export const LINES = {};
export const TEXTS = [{ id: "route", text: "Chennai to London", style: "label", t0: 7.2, t1: 9.8 }];
const S = {};
const ramp = (t, a, b) => Math.max(0, Math.min(1, (t - a) / (b - a)));

export async function build(kit) {
  S.place = await kit.place("space");
  S.man = await kit.person("hero", { outfit: "astronaut", at: [-1.6, 0.5, 0.5], turn: -30 });
  kit.label("route", 0.15, 0.25, { point: [0, 7.5, 2.25] }); // the middle of the route, once the Earth has turned
}

export function update(t, kit) {
  const k = ramp(t, 2, 4);
  const face = [13.08 + (35 - 13.08) * k, 80.27 + (40 - 80.27) * k];
  S.place.set(t, { face, routes: [["Chennai", "London", ramp(t, 4, 7)]], signal: t >= 6 ? (t - 6) * 0.6 : null, satellites: 1 });
  S.man.set(t, { moves: [[0, "float"]], mood: "happy" });
  if (t < 4) kit.look([-1.5, -4.2, 1.8], [-1, 4, 1.4]);
  else kit.look([0, -11, 1.6], [0, 12, 1.6]);
}
