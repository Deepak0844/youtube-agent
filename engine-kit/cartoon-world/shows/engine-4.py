"""A four-cylinder petrol engine, cut open: slow, then faster; the cylinders fire 1, 3, 4, 2.
`npm run cartoon-world -- clip engine-4`."""
DUR = 10.0
EV = []
TEXTS = [{"id": "order", "text": "Fires 1, 3, 4, 2", "style": "label", "t0": 1.0, "t1": 9.5}]
S = {}


def angle(t):
    return t * 120 if t < 6 else 720 + (t - 6) * 540


def build(kit):
    kit.place("street", light="sunny")
    S["e"] = kit.engine(cylinders=4, at=(0.0, 0.0, 0.0))
    kit.label("order", -0.4, 0.75, point=S["e"].point("spark-plug-1"))


def update(t, kit):
    S["e"].set(t, angle=angle(t))
    kit.look((0, -7.6, 1.25), (0, 0.4, 1.0))
