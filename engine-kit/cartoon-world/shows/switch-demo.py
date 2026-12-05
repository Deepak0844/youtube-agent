"""Two places in one film: home, then the street, then home again, cutting at 4 s and 8 s.
`npm run cartoon-world -- clip switch-demo`."""
DUR = 12.0
EV = []
TEXTS = [
    {"id": "home", "text": "At home", "style": "label", "t0": 0.5, "t1": 3.9},
    {"id": "street", "text": "Out on the street", "style": "label", "t0": 4.3, "t1": 7.9},
    {"id": "back", "text": "Home again", "style": "label", "t0": 8.3, "t1": 11.8},
]
S = {}


def build(kit):
    S["home"] = kit.place("home", light="evening")
    S["in"] = kit.person("hero", at=(0.9, 0.5, -0.75), turn=-20)
    kit.label("home", -0.4, 0.55, point=(0.9, 0.5, 0.85))
    kit.label("back", -0.4, 0.55, point=(0.9, 0.5, 0.85))
    S["street"] = kit.place("street", light="sunny")
    S["out"] = kit.person("hero", at=(0.6, 0.9, 0), turn=-15)
    S["auto"] = kit.add("auto")
    kit.label("street", 0.4, 0.55, point=(0.6, 0.9, 1.6))


def update(t, kit):
    outside = 4 <= t < 8
    S["in"].set(t, moves=[(0.0, "wave"), (8.0, "happy")], mood="happy")
    S["out"].set(t, moves=[(0.0, "walk"), (5.0, "point")], mood="happy", look=(-3, 3, 1) if t >= 5 else None)
    at, rolled, turn = kit.travel([(4.0, (-7.0, 3.1, 0.02)), (8.0, (6.0, 3.1, 0.02))], t)
    S["auto"].set(at=at, rolled=rolled, turn=turn)
    if outside:
        kit.go(S["street"])
        kit.look((0.8, -6.4, 1.75), (0.3, 0.8, 1.15))
    else:
        kit.look((0.4, -4.6, 0.95), (0.4, 0.6, 0.35))
