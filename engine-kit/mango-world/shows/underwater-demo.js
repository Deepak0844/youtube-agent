// Under the deep sea: the browser side of engine-kit/cartoon-world/shows/underwater-demo.py, the same numbers.
export const DUR = 10;
export const EV = [];
export const LINES = {};
export const TEXTS = [{ id: "signal", text: "A message on the cable", style: "label", t0: 6.2, t1: 9.8 }];
const S = {};

export async function build(kit) {
  S.place = await kit.place("underwater", { light: "deep" });
  S.diver = await kit.person("hero", { outfit: "diver", at: [-4, 0.6, 0.3], turn: -90 });
  kit.label("signal", 0.1, 0.55, { point: S.place.point("cable") });
}

export function update(t, kit) {
  S.place.set(t, { fish: 1, bubbles: 1, signal: t >= 5 ? 18 + (t - 5) * 3 : null });
  const mood = t >= 5.4 && t < 7.2 ? "shocked" : "happy";
  S.diver.set(t, { path: [[0, [-4, 0.6, 0.3]], [4, [-0.4, 0.9, 0.3]]], moves: [[0, "swim"], [4, "float"]], mood, look: t >= 5.4 ? S.place.point("cable") : null });
  if (t < 4) kit.look([-1.4, -4.6, 1.5], [-2, 0.8, 1]);
  else if (t < 6) kit.look([0.4, -2.4, 1.6], [-0.4, 0.9, 1.5]);
  else kit.look([1.6, -3.6, 1.5], [-0.6, 2.8, 0.5]);
}
