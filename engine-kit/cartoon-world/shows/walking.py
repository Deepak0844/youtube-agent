"""Five seconds of the main person: walks in, stops, waves, gets a shock and runs. `npm run cartoon-world -- clip walking`."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from hero import ground  # noqa: E402

DUR = 5.0
EV = []
TEXTS = []
PATH = [(0.0, (-1.5, 0.2, 0)), (1.6, (0.0, 0, 0)), (4.1, (0.0, 0, 0)), (5.2, (3.2, 0.2, 0))]
S = {}


def build(kit):
    ground(kit)
    S["hero"] = kit.person("hero")


def update(t, kit):
    S["hero"].set(t, path=PATH, moves=[(0.0, "stand"), (1.6, "wave"), (3.0, "shock"), (4.1, "stand")], mood="happy" if t < 3.0 else "shocked", look=(0.2, -5, 1.5) if 1.5 < t < 3.0 else None)
    kit.look((0.4, -4.3, 1.35), (0.0, 0, 1.0))
