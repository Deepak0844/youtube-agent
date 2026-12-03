"""The borewell's parts, one after another. `npm run cartoon-world -- clip borewell`."""
DUR = 20.0
EV = []
TEXTS = []
S = {}


def ramp(t, a, b):
    return max(0.0, min(1.0, (t - a) / (b - a)))


def build(kit):
    kit.place("village", light="sunny", cut=8.0)
    S["hole"] = kit.borewell(x=-0.5, deep=6.5, width=0.7, layers=[("soil", 0.9), ("clay", 1.3), ("sand", 0.8), ("rock", 5.0)])
    S["water"] = [kit.cracks(-3.2, -0.95, -7.6, -4.2), kit.cracks(-0.05, 2.4, -7.6, -4.2)]
    S["man"] = kit.person("hero", at=(1.1, 0.9, 0), turn=-35)
    S["rig"] = kit.add("drill-lorry", scale=0.7)
    S["stand"] = S["rig"].over(-0.5, S["hole"].y, turn=90)


def update(t, kit):
    hole = S["hole"]
    # he steps to the far side before the lorry comes, so it never stands in front of him
    S["man"].set(t, at=(1.1, 0.9, 0) if t < 4 else (-2.3, 0.9, 0), turn=-35 if t < 4 else 35, moves=[(0.0, "point"), (2.0, "stand")], mood="happy" if t < 2 else ("worried" if t < 5 else "happy"))
    for c in S["water"]:
        c.set(t)
    # 0-4 s a shallow hole and a bucket; 4-9 drill; 9-12 casing; 12-20 pump
    drilled = 1.2 + 5.3 * ramp(t, 5.5, 9.0)
    water = 0.8 + 0.7 * ramp(t, 2.0, 3.5) if t < 4 else 4.4
    hole.set(drilled, water=water if t < 12 or t >= 12 else None)
    hole.bucket(water - 0.1 if t < 2 else 1.1 - 1.7 * ramp(t, 3.0, 3.9) if t < 4 else 0.0, show=t < 4)
    x, y, _ = S["stand"]
    at, gone, _ = kit.travel([(4.0, (x + 9, y, 0)), (5.0, S["stand"]), (9.0, S["stand"]), (9.8, (x + 9, y, 0))], t)
    S["rig"].set(at=at, turn=90, rolled=-gone if t < 7 else gone, show=4.0 <= t < 9.8, open=ramp(t, 5.0, 5.5) - ramp(t, 8.7, 9.0), reach=drilled * ramp(t, 5.5, 5.6) * (t < 9.0) / 0.7)
    hole.chips(t, drilled, on=5.5 <= t < 9.0)
    hole.casing(3.2, amount=ramp(t, 10.0, 11.8), show=t >= 10.0)
    running = 15.0 <= t < 17.5
    hole.pump(0.2 + 5.9 * ramp(t, 12.0, 14.5), t, running=running, flow=0.0 if running else (None if t < 15 else 0.0 if t >= 17.5 else None), valve=True, hot=ramp(t, 18.5, 19.5), show=t >= 12.0)
    if t < 4:
        kit.look((0.2, -9.0, 0.9), (0.1, 0.4, 0.0))
    elif t < 10:
        kit.look((0.2, -19.0, -0.6), (0.1, 0.4, -2.0))
    elif t < 14.5:
        kit.look((0.0, -15.0, -1.0), (-0.2, 0.4, -2.0))
    else:
        kit.look((-0.3, -7.0, -4.9), (-0.45, 0.35, -5.0))
