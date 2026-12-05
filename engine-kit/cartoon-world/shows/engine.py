"""A one-cylinder petrol engine, cut open, on its stand in a mechanic's workshop corner: one slow cycle with each stroke
named, then faster. `npm run cartoon-world -- clip engine`."""
DUR = 12.0
EV = []
STROKES = [("intake", "Intake: air and fuel in"), ("compression", "Compression: squeezed"), ("power", "Power: spark, push down"), ("exhaust", "Exhaust: burnt gas out")]
TEXTS = [{"id": k, "text": text, "style": "label", "t0": 2.0 * i, "t1": 2.0 * i + 2.0} for i, (k, text) in enumerate(STROKES)]
S = {}


def angle(t):
    return t * 90 if t < 8 else 720 + (t - 8) * 540  # one slow cycle in 8 s, then fast


def build(kit):
    kit.place("street", light="sunny")
    shop = kit.add("workshop", at=(0.0, 0.0, 0.0))
    S["e"] = kit.engine(cylinders=1, at=shop.stand(), scale=0.6)
    for k, _ in STROKES:
        kit.label(k, 0.0, 0.8, point=S["e"].point("cylinder"))


def update(t, kit):
    a = angle(t)
    S["e"].set(t, angle=a, mark="spark-plug" if S["e"].phase(a) == "power" and t < 8 else None)
    kit.look((1.4, -4.6, 2.0), (0.3, 1.4, 1.05))
