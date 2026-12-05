"""The Earth from space: an astronaut floats; the Earth turns from Chennai towards London, a route grows between
them and a signal runs along it; one satellite goes round. 10 s. `npm run cartoon-world -- clip space-demo`."""
DUR = 10.0
EV = []
TEXTS = [{"id": "route", "text": "Chennai to London", "style": "label", "t0": 7.2, "t1": 9.8}]
S = {}


def ramp(t, a, b):
    return max(0.0, min(1.0, (t - a) / (b - a)))


def build(kit):
    S["place"] = kit.place("space")
    S["man"] = kit.person("hero", outfit="astronaut", at=(-1.6, 0.5, 0.5), turn=-30)
    kit.label("route", 0.15, 0.25, point=(0.0, 7.5, 2.25))  # the middle of the route, once the Earth has turned


def update(t, kit):
    k = ramp(t, 2.0, 4.0)
    face = [13.08 + (35.0 - 13.08) * k, 80.27 + (40.0 - 80.27) * k]
    S["place"].set(t, face=face, routes=[("Chennai", "London", ramp(t, 4.0, 7.0))], signal=(t - 6.0) * 0.6 if t >= 6.0 else None, satellites=1)
    S["man"].set(t, moves=[(0.0, "float")], mood="happy")
    if t < 4:
        kit.look((-1.5, -4.2, 1.8), (-1.0, 4.0, 1.4))
    else:
        kit.look((0.0, -11.0, 1.6), (0.0, 12.0, 1.6))
