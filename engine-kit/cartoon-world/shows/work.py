"""Digging a pit and working a hand pump. `npm run cartoon-world -- sheet work`."""
DUR = 12.0
EV = []
TEXTS = []
S = {}


def build(kit):
    kit.place("village", light="sunny", cut=5.0)
    S["hero"] = kit.person("hero", at=(-2.0, 1.4, 0), turn=60)
    S["shovel"] = kit.add("shovel")
    S["dig"] = kit.digging(at=(-2.0, 1.4, 0), turn=60)
    # a person pumping stands 1.31 m behind the handle's pin, facing the pump, with the pump's own turn
    S["pump"] = kit.add("hand-pump", at=(1.0, 1.2, 0), turn=-90)
    S["pumper"] = kit.person("farmer", at=(2.31, 1.2, 0), turn=-90)
    S["pot"] = kit.add("pot", at=(0.42, 1.2, 0.1))
    S["water"] = kit.pour(S["pump"].spout(), floor=0.42, forward=(-1, 0))


def update(t, kit):
    S["shovel"].set()
    S["hero"].set(t, moves=[(0.0, "dig")], hold=S["shovel"])
    S["dig"].set(t)
    S["pump"].set()
    S["pumper"].set(t, moves=[(0.0, "pump")], hold=S["pump"])
    S["water"].set(t, amount=kit.clamp(1.2 - kit.stroke(t - 0.3)))
    if t < 6:
        kit.look((-1.6, -3.4, 2.4), (-1.5, 0.9, 0.5))
    else:
        kit.look((1.35, -4.9, 1.9), (1.35, 1.2, 0.8))
