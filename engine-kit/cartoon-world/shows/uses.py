"""People using things, and the drill at work: one picture for each second. `npm run cartoon-world -- sheet uses`."""
import math


# words, who, outfit, movement, seconds into it, thing, in the hands?, seen from (degrees), metres wide, height looked at
CELLS = [
    ("digs", "hero", "work", "dig", 0.45, "shovel", True, 55, 1.7, 0.8), ("lifts the soil", "farmer", "everyday", "dig", 1.1, "shovel", True, 40, 1.8, 0.9), ("hammers", "worker", "everyday", "hammer", 0.12, "hammer", True, 40, 1.4, 1.0), ("strikes", "worker", "everyday", "hammer", 0.42, "hammer", True, 60, 1.4, 0.9),
    ("carries a bucket", "shopkeeper", "everyday", "walk", 0.5, "bucket", True, 40, 1.5, 0.85), ("carries a pot", "grandmother", "everyday", "carry", 0.4, "pot", True, 35, 1.4, 0.85), ("carries a pipe", "hero", "work", "carry", 0.4, "pipe", True, 30, 2.4, 0.9), ("child, bucket", "child", "everyday", "stand", 0.4, "bucket", True, 20, 1.2, 0.6),
    ("sits on a chair", "hero", "everyday", "sit", 1.0, "chair", False, 50, 1.5, 0.7), ("sits on the sofa", "grandmother", "everyday", "sit", 1.0, "sofa", False, 35, 2.3, 0.6), ("climbs", "hero", "work", "climb", 0.25, "ladder", False, 125, 2.0, 1.3),
]
BEHIND = {"chair": 0.19, "sofa": 0.16, "ladder": -0.40}  # metres the thing stands behind the person (before them: less than 0)
DUR = len(CELLS) + 3.0
EV = []
TEXTS = [{"id": f"c{i}", "text": c, "style": "label", "t0": float(i), "t1": i + 1.0} for i, c in enumerate([c[0] for c in CELLS] + ["mast down", "mast up", "3 metres deep"])]
S = {}


def build(kit):
    S["who"] = {k: kit.person(*k) for k in {(c[1], c[2]): None for c in CELLS}}
    S["things"] = {n: kit.add(n) for n in {c[5]: None for c in CELLS}}
    kit.place("street", light="sunny", around=(0, 0, 0), cut=6.0)
    kit.ground([("soil", 0.9), ("sand", 1.9), ("rock", 4.0)], holes=[(4.22, 4.58, -3.2, 0.0)])
    S["drill"] = kit.add("drill-lorry", at=(0.0, 0.30, 0.0), turn=-90)
    for i in range(len(TEXTS)):
        kit.label(f"c{i}", 0, 0.84)


def update(t, kit):
    i = min(int(t), int(DUR) - 1)
    for p in S["who"].values():
        p.set(0.0, show=False)
    for x in S["things"].values():
        x.set(show=False)
    k = i - len(CELLS)
    S["drill"].set(show=k >= 0, open=[0.0, 1.0, 1.0][max(k, 0)], reach=3.0 if k == 2 else 0.0)
    if k >= 0:
        kit.look((1.8, -27.0, 5.0) if k < 2 else (4.4, -15.0, 0.5), (1.2, 0, 2.6) if k < 2 else (3.6, 0, -0.4))
        return
    _, who, outfit, move, at, thing, held, angle, wide, mid = CELLS[i]
    p, x, here = S["who"][who, outfit], S["things"][thing], (0.0, 3.2, 0.02)
    x.set(at=here if held else (here[0], here[1] + BEHIND[thing], here[2]))
    p.set(at, at=here, moves=[(0.0, move)], hold=x if held else None)
    d, a = wide / 0.405, math.radians(angle)
    kit.look((here[0] + math.sin(a) * d, here[1] - math.cos(a) * d, mid + d * 0.08), (here[0], here[1], mid))
