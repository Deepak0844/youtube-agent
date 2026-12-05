// A computer, cut open: the browser side of engine-kit/cartoon-world/shows/computer.py, the same numbers.
export const DUR = 12;
export const EV = [];
export const LINES = {};
export const TEXTS = [
  { id: "memory", text: "Memory", style: "label", t0: 3.0, t1: 5.5 },
  { id: "cpu", text: "Processor", style: "label", t0: 8.6, t1: 11.8 },
];
const S = {};
const ramp = (t, a, b) => Math.max(0, Math.min(1, (t - a) / (b - a)));

export async function build(kit) {
  await kit.place("city", { light: "evening" });
  S.pc = await kit.computer({ form: "desktop", at: [-1.1, 0, 0] });
  S.rack = await kit.computer({ form: "server", at: [1.3, 0, 0] });
  S.man = await kit.person("hero", { at: [-2.4, 0.5, 0], turn: -40 });
  kit.label("memory", 0.45, 0.55, { point: S.pc.point("memory") });
  const [x, y, z] = S.rack.point("processor");
  kit.label("cpu", -0.45, 0.5, { point: [x, y - 0.9, z] }); // where it stands once slid out
}

export function update(t, kit) {
  const on = t >= 2;
  const path = t < 4.2 ? "storage-memory" : t < 5 ? "memory-processor" : "processor-network";
  S.pc.set(t, { open: ramp(t, 0.5, 2), power: on, spun: Math.max(0, t - 2) * 3, data: t >= 3 ? { [path]: (t - 3) * 0.9 } : null, heat: ramp(t, 3.5, 5.5), mark: t >= 3 && t < 5.5 ? "memory" : null });
  S.rack.set(t, { open: ramp(t, 7.5, 8.5), power: true, spun: t * 4, data: t >= 8.5 ? { "network-board": (t - 8.5) * 0.7 } : null, heat: 0.4, out: ramp(t, 6, 7.5), mark: t >= 8.6 ? "processor" : null });
  S.man.set(t, { moves: [[0, "stand"], [2, "point"], [3, "stand"]], look: t < 5.8 ? S.pc.point("fan") : S.rack.point("processor") });
  if (t < 5.8) kit.look([-1.0, -3.8, 1.4], [-1.1, 0.7, 1.15]);
  else if (t < 8.4) kit.look([1.0, -6.0, 1.8], [1.1, 0, 1.2]); // the whole rack, the server sliding out
  else kit.look([1.3, -1.7, 3.3], [1.3, -0.45, 1.1]);
}
