// Two places in one film: the browser side of engine-kit/cartoon-world/shows/switch-demo.py, the same numbers.
export const DUR = 12;
export const EV = [];
export const LINES = {};
export const TEXTS = [
  { id: "home", text: "At home", style: "label", t0: 0.5, t1: 3.9 },
  { id: "street", text: "Out on the street", style: "label", t0: 4.3, t1: 7.9 },
  { id: "back", text: "Home again", style: "label", t0: 8.3, t1: 11.8 },
];
const S = {};

export async function build(kit) {
  S.home = await kit.place("home", { light: "evening" });
  S.in = await kit.person("hero", { at: [0.9, 0.5, -0.75], turn: -20 });
  kit.label("home", -0.4, 0.55, { point: [0.9, 0.5, 0.85] });
  kit.label("back", -0.4, 0.55, { point: [0.9, 0.5, 0.85] });
  S.street = await kit.place("street", { light: "sunny" });
  S.out = await kit.person("hero", { at: [0.6, 0.9, 0], turn: -15 });
  S.auto = await kit.add("auto");
  kit.label("street", 0.4, 0.55, { point: [0.6, 0.9, 1.6] });
}

export function update(t, kit) {
  const outside = t >= 4 && t < 8;
  S.in.set(t, { moves: [[0, "wave"], [8, "happy"]], mood: "happy" });
  S.out.set(t, { moves: [[0, "walk"], [5, "point"]], mood: "happy", look: t >= 5 ? [-3, 3, 1] : null });
  const [at, rolled, turn] = kit.travel([[4, [-7, 3.1, 0.02]], [8, [6, 3.1, 0.02]]], t);
  S.auto.set({ at, rolled, turn });
  if (outside) {
    kit.go(S.street);
    kit.look([0.8, -6.4, 1.75], [0.3, 0.8, 1.15]);
  } else kit.look([0.4, -4.6, 0.95], [0.4, 0.6, 0.35]);
}
