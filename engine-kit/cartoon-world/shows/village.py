"""The village: three views in four kinds of light. `npm run cartoon-world -- places village`."""
import math

LIGHTS = ("sunny", "rain", "evening", "night")
VIEWS = (("wide", (1.6, -21.0, 4.2), (0.3, 0, 1.0)), ("people", (1.5, -6.4, 1.75), (0.5, 0.5, 1.15)), ("field", (5.2, -3.5, 3.4), (4.6, 8.0, 1.0)))
DUR = 12.0
EV = []
TEXTS = []
S = {}


def build(kit):
    light = LIGHTS[SHOW]
    kit.place("village", light=light, cut=8.0)
    S["hero"] = kit.person("hero", "rain" if light == "rain" else "everyday", at=(1.0, 0.8, 0), turn=-15)
    S["farmer"] = kit.person("farmer", at=(-0.4, 1.0, 0), turn=25)
    S["shovel"] = kit.add("shovel")
    S["bicycle"] = kit.add("bicycle", at=(-2.3, 2.4, 0.01), turn=80)


def update(t, kit):
    _, position, target = VIEWS[min(2, int(t) % 3)]
    S["hero"].set(t, moves=[(0.0, "wave"), (3.0, "point")], mood="happy")
    S["shovel"].set()
    S["farmer"].set(t, moves=[(0.0, "dig")], hold=S["shovel"])
    kit.look((position[0] + 0.05 * math.sin(t), position[1], position[2]), target)
