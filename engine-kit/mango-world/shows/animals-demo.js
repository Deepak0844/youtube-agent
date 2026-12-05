// A village lane: the browser side of engine-kit/cartoon-world/shows/animals-demo.py, the same numbers.
export const DUR = 10;
export const EV = [];
export const LINES = {};
export const TEXTS = [];
const S = {};
const HERO = [[0, [-3.6, 1, 0]], [8, [1.6, 1, 0]]];
const DOG = [[0, [-3, 0.5, 0]], [3, [-2.1, 0.5, 0]], [6, [-0.75, 0.5, 0]], [8, [-0.25, 0.5, 0]]];

export async function build(kit) {
  await kit.place("village", { light: "sunny" });
  S.hero = await kit.person("hero", { at: HERO[0][1], turn: 90 });
  S.dog = await kit.animal("dog", { at: DOG[0][1], turn: 90 });
  S.cow = await kit.animal("cow", { coat: "white-black", at: [0.9, 2.6, 0], turn: -35 });
}

export function update(t, kit) {
  const [hero] = kit.travel(HERO, t);
  S.hero.set(t, { path: HERO, turn: 90 });
  S.dog.set(t, { path: DOG, turn: 90, look: t >= 8 ? [hero[0], hero[1], 1.5] : null });
  S.cow.set(t, { look: [hero[0], hero[1], 1.5] });
  if (t >= 5.5 && t < 8.6) {
    const x = kit.travel(DOG, t)[0][0];
    kit.look([x + 0.3, -1.6, 0.3], [x + 0.3, 0.5, 0.2]);
  } else kit.look([-1, -9.5, 1.6], [-1, 1.2, 0.7]);
}
