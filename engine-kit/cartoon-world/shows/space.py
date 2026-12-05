"""The Earth from space: India in front, then close on it, then London. `npm run cartoon-world -- places space`."""
import math

LIGHTS = ("space",)
SHOW = globals().get("SHOW", 0)
VIEWS = (("Chennai", (0.0, -11.0, 1.6), (0.0, 12.0, 1.6)), ("Chennai", (0.0, 2.5, 2.4), (0.0, 12.0, 2.4)), ("London", (0.0, -11.0, 1.6), (0.0, 12.0, 1.6)))
DUR = 12.0
EV = []
TEXTS = []
S = {}


def build(kit):
    S["place"] = kit.place("space", light=LIGHTS[SHOW])


def update(t, kit):
    face, position, target = VIEWS[min(2, int(t) % 3)]
    S["place"].set(t, face=face)
    kit.look((position[0] + 0.05 * math.sin(t), position[1], position[2]), target)
