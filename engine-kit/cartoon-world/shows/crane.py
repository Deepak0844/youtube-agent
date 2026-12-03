"""The demo crane at work. `npm run cartoon-world -- clip crane`."""
from hero import ground

DUR = 6.0
EV = []
TEXTS = []
S = {}


def ramp(t, a, b):
    return max(0.0, min(1.0, (t - a) / (b - a)))


def build(kit):
    ground(kit)
    S["crane"] = kit.add("crane", turn=90)
    S["second"] = kit.add("crane", at=(1.0, 5.0, 0), turn=60, colour="D8432F")
    S["man"] = kit.person("hero", at=(2.6, -1.8, 0), turn=-30)


def update(t, kit):
    # drives in for 3 seconds, then raises its arm
    at, gone, turn = kit.travel([(0.0, (7.0, 0.0, 0)), (3.0, (-0.5, 0.0, 0))], t)
    S["crane"].set(at=at, turn=turn, rolled=gone, open=ramp(t, 3.3, 5.3))
    S["man"].set(t, moves=[(0.0, "stand"), (3.3, "point")])
    kit.look((0.0, -19.0, 5.0), (0.3, 0.0, 2.2))
