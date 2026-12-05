"""Under the sea: three views in its two lights. `npm run cartoon-world -- places underwater`."""
import math

LIGHTS = ("shallow", "deep")
SHOW = globals().get("SHOW", 0)  # set by `places`; a still pair draws the first light
VIEWS = (("wide", (0.0, -7.0, 1.6), (0.0, 4.0, 1.2)), ("people", (0.4, -3.4, 1.5), (0.2, 1.0, 1.3)), ("up", (0.0, -4.0, 0.6), (0.4, 6.0, 4.0)))
DUR = 12.0
EV = []
TEXTS = []
S = {}


def build(kit):
    S["place"] = kit.place("underwater", light=LIGHTS[SHOW])
    S["hero"] = kit.person("hero", at=(-0.3, 1.0, 0.6), turn=-20)


def update(t, kit):
    _, position, target = VIEWS[min(2, int(t) % 3)]
    S["hero"].set(t, moves=[(0.0, "wave")], mood="happy")
    kit.look((position[0] + 0.05 * math.sin(t), position[1], position[2]), target)
