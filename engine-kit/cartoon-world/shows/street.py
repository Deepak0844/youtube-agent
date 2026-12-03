"""The Indian street: three views in four kinds of light. `npm run cartoon-world -- places street`."""
import math

LIGHTS = ("sunny", "rain", "evening", "night")
VIEWS = (("wide", (1.6, -21.0, 4.2), (0.3, 0, 1.0)), ("people", (1.5, -6.4, 1.75), (0.15, 0.5, 1.15)), ("underground", (-1.6, -9.6, -2.2), (-0.4, 0, -3.1)))
DUR = 12.0
EV = []
TEXTS = []
S = {}


def build(kit):
    light = LIGHTS[SHOW]
    kit.place("street", light=light, cut=8.0)
    kit.ground([("soil", 0.9), ("sand", 1.9), ("rock", 2.0), ("wetrock", 3.2)], holes=[(-1.0, -0.4, -6.6, 0.0)])
    pipe = kit.mat("pipe", "2F7FC1", rough=0.35)
    kit.cyl("casing", (-0.7, 0.35, -2.9), 0.16, 6.4, pipe)
    for z in (-1.0, -2.6, -4.2, -5.8):
        kit.cyl("collar", (-0.7, 0.35, z), 0.195, 0.16, kit.mat("collar", "25659B", rough=0.35))
    S["water"] = kit.water(-0.99, -0.41, 0.03, 1.08, -4.9, waves=0.03, deep=1.65)
    S["hero"] = kit.person("hero", "rain" if light == "rain" else "everyday", at=(0.75, 0.7, 0), turn=-15)
    S["auto"] = kit.add("auto")
    S["parked"] = kit.add("auto", at=(5.4, 5.0, 0.02), turn=-90, colour="F2B21F")
    S["cracks"] = kit.cracks(0.0, 2.4, -6.4, -4.9)
    S["smoke"] = kit.smoke((-0.7, 0.35, 0.35), size=0.8)


def update(t, kit):
    _, position, target = VIEWS[min(2, int(t) % 3)]
    S["hero"].set(t, moves=[(0.0, "wave"), (3.0, "point"), (6.0, "shock")], mood="happy" if t < 6 else "shocked", look=(0.5, -5, 1.4) if t < 3 else None)
    at, rolled, turn = kit.travel([(0.0, (-7.0, 3.1, 0.02)), (12.0, (9.0, 3.1, 0.02))], t)
    S["auto"].set(at=at, rolled=rolled, turn=turn)
    S["water"].set(t)
    S["cracks"].set(t)
    S["smoke"].set(t, 0.5 if int(t) % 3 == 0 else 0.0)
    kit.look((position[0] + 0.05 * math.sin(t), position[1], position[2]), target)
