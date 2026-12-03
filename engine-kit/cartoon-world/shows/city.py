"""The city road: three views in four kinds of light. `npm run cartoon-world -- places city`."""
import math

LIGHTS = ("sunny", "rain", "evening", "night")
VIEWS = (("wide", (1.6, -21.0, 4.2), (0.3, 0, 1.0)), ("people", (1.5, -6.4, 1.75), (0.3, 0.5, 1.15)), ("road", (3.4, -5.0, 4.6), (0.2, 9.0, 1.9)))
DUR = 12.0
EV = []
TEXTS = []
S = {}


def build(kit):
    light = LIGHTS[SHOW]
    kit.place("city", light=light, cut=8.0)
    S["hero"] = kit.person("hero", "rain" if light == "rain" else "everyday", at=(0.95, 0.8, 0), turn=-15)
    S["bus"] = kit.add("bus")
    S["auto"] = kit.add("auto")


def update(t, kit):
    _, position, target = VIEWS[min(2, int(t) % 3)]
    S["hero"].set(t, moves=[(0.0, "wave"), (3.0, "point")], mood="happy")
    for name, path in (("bus", [(0.0, (-9.5, 7.6, 0.02)), (12.0, (22.0, 7.6, 0.02))]), ("auto", [(0.0, (7.0, 3.9, 0.02)), (12.0, (-12.0, 3.9, 0.02))])):
        at, rolled, turn = kit.travel(path, t)
        S[name].set(at=at, rolled=rolled, turn=turn)
    kit.look((position[0] + 0.05 * math.sin(t), position[1], position[2]), target)
