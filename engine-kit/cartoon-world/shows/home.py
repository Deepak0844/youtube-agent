"""The home: the whole room, somebody at the table, and a small thing on the table. `npm run cartoon-world -- places home`."""
import math

LIGHTS = ("sunny", "rain", "evening", "night")
VIEWS = (("room", (0.3, -8.6, 1.5), (0.1, 1.0, 0.55), 0.0), ("kitchen", (0.7, -3.1, 0.75), (1.45, 1.2, 0.2), 0.0), ("table", (0.02, -1.25, 0.22), (0.0, 0.0, 0.10), 0.8))
DUR = 12.0
EV = []
TEXTS = []
S = {}


def build(kit):
    kit.place("home", light=LIGHTS[SHOW])
    S["hero"] = kit.person("hero", at=(1.15, -0.15, -0.75), turn=-12)
    S["gran"] = kit.person("grandmother", at=(-2.4, 1.86, -0.75))
    S["pot"] = kit.add("pot", at=(0.0, 0.0, 0.0), turn=20, scale=0.6, colour="DBA445")


def update(t, kit):
    _, position, target, blur = VIEWS[min(2, int(t) % 3)]
    S["hero"].set(t, moves=[(0.0, "wave"), (3.0, "point")], mood="happy", show=int(t) % 3 != 2)
    S["gran"].set(t, moves=[(0.0, "sit")])
    kit.look((position[0] + 0.02 * math.sin(t), position[1], position[2]), target, blur)
