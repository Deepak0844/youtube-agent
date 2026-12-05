// Under the sea for a still: the browser side of engine-kit/cartoon-world/shows/underwater.py (LIGHT picks the light).
export const DUR = 12;
export const EV = [];
export const LINES = {};
export const TEXTS = [];
const S = {};
const VIEWS = [[[0, -7, 1.6], [0, 4, 1.2]], [[0.4, -3.4, 1.5], [0.2, 1, 1.3]], [[0, -4, 0.6], [0.4, 6, 4]]];
const LIGHT = "shallow";

export async function build(kit) {
  S.place = await kit.place("underwater", { light: LIGHT });
  S.hero = await kit.person("hero", { at: [-0.3, 1, 0.6], turn: -20 });
}

export function update(t, kit) {
  const [position, target] = VIEWS[Math.min(2, Math.floor(t) % 3)];
  S.hero.set(t, { moves: [[0, "wave"]], mood: "happy" });
  kit.look([position[0] + 0.05 * Math.sin(t), position[1], position[2]], target);
}
