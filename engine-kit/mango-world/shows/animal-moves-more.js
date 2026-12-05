// Every movement and mood of the buffalo and the goat: the browser side of engine-kit/cartoon-world/shows/animal-moves-more.py.
export const DUR = 21;
export const EV = [];
export const LINES = {};
export const TEXTS = [];
const S = {};
const WAY = [[0, -5], [2, -5], [5, -3.95], [8, 0.85], [13, 0.85], [15, 1.55]];
const MOVES = [[0, "stand"], [8, "eat"], [10.5, "rest"], [12, "stand"]]; // up a second before it walks on at 13
const MOODS = [[15, "calm"], [17, "happy"], [19, "alarmed"]];
const path = (y) => WAY.map(([t, x]) => [t, [x, y, 0]]);

export async function build(kit) {
  await kit.place("village", { light: "sunny" });
  S.buffalo = await kit.animal("buffalo", { at: [WAY[0][1], 2.4, 0], turn: 90 });
  S.goat = await kit.animal("goat", { at: [WAY[0][1], 1, 0], turn: 90 });
}

export function update(t, kit) {
  const mood = [...MOODS].reverse().find(([a]) => a <= t)?.[1] ?? "calm";
  S.buffalo.set(t, { path: path(2.4), turn: 90, moves: MOVES, mood });
  S.goat.set(t, { path: path(1), turn: 90, moves: MOVES, mood });
  const x = kit.travel(path(1), t)[0][0];
  if (t >= 6 && t < 7.5) kit.look([x, -1.4, 0.3], [x, 1, 0.25]);
  else if (t >= 11.5 && t < 12.8) kit.look([x + 0.6, -2.8, 0.6], [x, 1.7, 0.35]);
  else if (t >= 15) kit.look([x - 0.4, -4.2, 1.2], [x - 0.4, 1.7, 0.8]);
  else kit.look([x, -7.5, 1.5], [x, 1.6, 0.6]);
}
