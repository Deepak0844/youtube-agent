// A one-cylinder petrol engine, cut open, on its stand in a workshop corner: the browser side of
// engine-kit/cartoon-world/shows/engine.py, the same numbers.
export const DUR = 12;
export const EV = [];
export const LINES = {};
const STROKES = [["intake", "Intake: air and fuel in"], ["compression", "Compression: squeezed"], ["power", "Power: spark, push down"], ["exhaust", "Exhaust: burnt gas out"]];
export const TEXTS = STROKES.map(([id, text], i) => ({ id, text, style: "label", t0: 2 * i, t1: 2 * i + 2 }));
const S = {};
const angle = (t) => (t < 8 ? t * 90 : 720 + (t - 8) * 540); // one slow cycle in 8 s, then fast

export async function build(kit) {
  await kit.place("street", { light: "sunny" });
  const shop = await kit.add("workshop", { at: [0, 0, 0] });
  S.e = await kit.engine({ cylinders: 1, at: shop.stand(), scale: 0.6 });
  for (const [k] of STROKES) kit.label(k, 0, 0.8, { point: S.e.point("cylinder") });
}

export function update(t, kit) {
  const a = angle(t);
  S.e.set(t, { angle: a, mark: S.e.phase(a) === "power" && t < 8 ? "spark-plug" : null });
  kit.look([1.4, -4.6, 2.0], [0.3, 1.4, 1.05]);
}
