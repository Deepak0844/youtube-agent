"""Under the deep sea: a diver swims in among the fish, stops, and is shocked as a signal races along the cable. 10 s.
`npm run cartoon-world -- clip underwater-demo`."""
DUR = 10.0
EV = []
TEXTS = [
    {"id": "signal", "text": "A message on the cable", "style": "label", "t0": 6.2, "t1": 9.8},
]
S = {}


def build(kit):
    S["place"] = kit.place("underwater", light="deep")
    S["diver"] = kit.person("hero", outfit="diver", at=(-4.0, 0.6, 0.3), turn=-90)
    kit.label("signal", 0.1, 0.55, point=S["place"].point("cable"))


def update(t, kit):
    S["place"].set(t, fish=1.0, bubbles=1.0, signal=18.0 + (t - 5.0) * 3.0 if t >= 5.0 else None)
    mood = "shocked" if 5.4 <= t < 7.2 else "happy"
    S["diver"].set(t, path=[(0.0, (-4.0, 0.6, 0.3)), (4.0, (-0.4, 0.9, 0.3))], moves=[(0.0, "swim"), (4.0, "float")], mood=mood, look=S["place"].point("cable") if t >= 5.4 else None)
    if t < 4:
        kit.look((-1.4, -4.6, 1.5), (-2.0, 0.8, 1.0))
    elif t < 6:
        kit.look((0.4, -2.4, 1.6), (-0.4, 0.9, 1.5))
    else:
        kit.look((1.6, -3.6, 1.5), (-0.6, 2.8, 0.5))
