// The Earth from space for a still: the browser side of engine-kit/cartoon-world/shows/space.py.
export const DUR = 12;
export const EV = [];
export const LINES = {};
export const TEXTS = [];
const S = {};
const VIEWS = [["Chennai", [0, -11, 1.6], [0, 12, 1.6]], ["Chennai", [0, 2.5, 2.4], [0, 12, 2.4]], ["London", [0, -11, 1.6], [0, 12, 1.6]]];

export async function build(kit) {
  S.place = await kit.place("space");
}

export function update(t, kit) {
  const [face, position, target] = VIEWS[Math.min(2, Math.floor(t) % 3)];
  S.place.set(t, { face });
  kit.look([position[0] + 0.05 * Math.sin(t), position[1], position[2]], target);
}
