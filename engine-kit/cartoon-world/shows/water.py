"""The borewell's water pieces: a scoop in wet sand, a dug well, mud, then the bore. `npm run cartoon-world -- clip water`."""
DUR = 10.0
EV = []
TEXTS = []
S = {}


def ramp(t, a, b):
    return max(0.0, min(1.0, (t - a) / (b - a)))


def build(kit):
    kit.place("village", light="sunny", cut=8.0)
    S["hole"] = kit.borewell(x=-0.3, deep=6.5, width=0.65, layers=[("soil", 0.5), ("sand", 2.4), ("clay", 1.0), ("rock", 5.0)], well=(1.7, 2.5))
    S["man"] = kit.person("hero", at=(-1.8, 0.9, 0), turn=35)


def update(t, kit):
    hole = S["hole"]
    S["man"].set(t, at=(-1.8, 0.9, 0), turn=35, moves=[(0.0, "stand")], mood="happy" if t < 6 else "worried")
    # 0-3 s scoop; 3-6 dug well; 6-8 the level sinks to mud; 8-10 a bore
    level = 0.25 + 1.55 * ramp(t, 3.0, 4.5) + 1.2 * ramp(t, 6.0, 7.5) + 1.4 * ramp(t, 8.0, 8.5)
    hole.groundwater(level)
    hole.set(6.0 * ramp(t, 8.0, 9.2), water=level)
    if t < 8:
        dug = 0.55 * ramp(t, 0.2, 1.2) + 1.95 * ramp(t, 3.0, 4.2)
        hole.well(dug, water=level, mud=ramp(t, 7.0, 7.5), lined=t >= 3.0)
    if 4.5 <= t < 8:
        hole.bucket(min(2.4, level + 0.1) * ramp(t, 4.5, 5.5))
    if t < 3:
        kit.look((-0.5, -8.0, 0.5), (-0.4, 0.4, -0.1))
    elif t < 8:
        kit.look((-0.4, -12.0, -0.2), (-0.4, 0.4, -1.0))
    else:
        kit.look((-0.3, -18.0, -1.0), (-0.3, 0.4, -2.5))
