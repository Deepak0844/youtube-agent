"""The data centre: three views in its two lights. `npm run cartoon-world -- places datacentre`."""
import math

LIGHTS = ("bright", "dim")
VIEWS = (("wide", (0.0, -6.5, 1.7), (0.0, 4.0, 1.25)), ("people", (0.5, -3.2, 1.6), (0.3, 0.9, 1.2)), ("bay", (0.1, -2.8, 1.5), (1.6, 1.0, 1.1)))
DUR = 12.0
EV = []
TEXTS = []
S = {}


def build(kit):
    S["place"] = kit.place("datacentre", light=LIGHTS[SHOW])
    S["server"] = kit.computer("server", at=S["place"].point("empty-bay"))
    S["hero"] = kit.person("hero", at=(-0.3, 0.9, 0), turn=-20)


def update(t, kit):
    _, position, target = VIEWS[min(2, int(t) % 3)]
    S["place"].set(t, busy=0.6, door=min(1.0, max(0.0, t - 1.0)))
    S["server"].set(t, power=True, out=min(1.0, max(0.0, t - 2.0)))
    S["hero"].set(t, moves=[(0.0, "wave"), (3.0, "point")], mood="happy", look=(1.75, 0.6, 1.1))
    kit.look((position[0] + 0.05 * math.sin(t), position[1], position[2]), target)
