"""The beach: three views in four kinds of light. `npm run cartoon-world -- places beach`."""
import math

LIGHTS = ("sunny", "rain", "evening", "night")
VIEWS = (("wide", (1.2, -21.0, 4.2), (0.6, 0, 1.0)), ("people", (0.9, -6.6, 2.0), (0.25, 0.5, 1.0)), ("under the sea", (5.4, -9.6, 0.6), (4.8, 0, -0.9)))
DUR = 12.0
EV = []
TEXTS = []
S = {}


def build(kit):
    light = LIGHTS[SHOW]
    kit.place("beach", light=light, cut=8.0)
    S["hero"] = kit.person("hero", "rain" if light == "rain" else "everyday", at=(-0.55, 0.9, 0), turn=8)


def update(t, kit):
    _, position, target = VIEWS[min(2, int(t) % 3)]
    S["hero"].set(t, moves=[(0.0, "wave"), (3.0, "point")], mood="happy")
    kit.look((position[0] + 0.05 * math.sin(t), position[1], position[2]), target)
