// A one-cylinder petrol engine, cut open: the browser side of engine-kit/cartoon-world/shows/engine.py, the same numbers.
export const DUR = 12;
export const EV = [];
export const LINES = {};
const STROKES = [["intake", "Intake: air and fuel in"], ["compression", "Compression: squeezed"], ["power", "Power: spark, push down"], ["exhaust", "Exhaust: burnt gas out"]];
export const TEXTS = STROKES.map(([id, text], i) => ({ id, text, style: "label", t0: 2 * i, t1: 2 * i + 2 }));
const S = {};
const angle = (t) => (t < 8 ? t * 90 : 720 + (t - 8) * 540); // one slow cycle in 8 s, then fast

export async function build(kit) {
  await kit.place("street", { light: "sunny" });
  S.e = await kit.engine({ cylinders: 1, at: [0, 0, 0] });
  for (const [k] of STROKES) kit.label(k, 0, 0.8, { point: S.e.point("cylinder") });
}

export function update(t, kit) {
  const a = angle(t);
  S.e.set(t, { angle: a, mark: S.e.phase(a) === "power" && t < 8 ? "spark-plug" : null });
  kit.look([0.2, -4.3, 1.35], [-0.05, 0.4, 1.15]);
}
