// A four-cylinder petrol engine, cut open: the browser side of engine-kit/cartoon-world/shows/engine-4.py.
export const DUR = 10;
export const EV = [];
export const LINES = {};
export const TEXTS = [{ id: "order", text: "Fires 1, 3, 4, 2", style: "label", t0: 1, t1: 9.5 }];
const S = {};
const angle = (t) => (t < 6 ? t * 120 : 720 + (t - 6) * 540);

export async function build(kit) {
  await kit.place("street", { light: "sunny" });
  const shop = await kit.add("workshop", { at: [0, 0, 0] });
  S.e = await kit.engine({ cylinders: 4, at: shop.stand(), scale: 0.6 });
  kit.label("order", -0.4, 0.75, { point: S.e.point("spark-plug-1") });
}

export function update(t, kit) {
  S.e.set(t, { angle: angle(t) });
  kit.look([0.9, -4.8, 1.8], [0.5, 1.3, 1.0]);
}
