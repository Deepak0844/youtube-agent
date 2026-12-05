"""Home water, cut open: the pump fills the roof tank, the float rises, the tap opens, water goes down the drain.
`npm run cartoon-world -- clip water-home`."""
DUR = 12.0
EV = []
TEXTS = [
    {"id": "tank", "text": "Roof tank", "style": "label", "t0": 1.0, "t1": 6.0},
    {"id": "tap", "text": "Kitchen tap", "style": "label", "t0": 7.0, "t1": 11.5},
]
S = {}


def ramp(t, a, b):
    return max(0.0, min(1.0, (t - a) / (b - a)))


def build(kit):
    kit.place("street", light="sunny", cut=3.0)
    S["water"] = kit.water_home(x=0.0)
    S["man"] = kit.person("hero", at=(2.4, 0.45, 0), turn=-30)
    kit.label("tank", 0.42, 0.78, point=S["water"].point("tank"))
    kit.label("tap", 0.45, 0.25, point=S["water"].point("tap"))


def update(t, kit):
    w = S["water"]
    tank = 0.15 + 0.85 * ramp(t, 0.5, 5.5)
    w.set(t, sump=0.9 - 0.3 * ramp(t, 0.5, 5.5), tank=tank, pump=t < 6.0, tap=ramp(t, 7.0, 7.6), mark="tank" if 1.0 <= t < 6.0 else "tap" if 7.0 <= t < 11.5 else None)
    S["man"].set(t, moves=[(0.0, "stand"), (7.0, "point"), (8.0, "stand")], look=w.point("tank") if t < 6.5 else w.point("tap"))
    if t < 6.5:
        kit.look((0.6, -11.5, 2.4), (0.4, 0.4, 1.45))
    else:
        kit.look((0.9, -4.6, 1.3), (0.7, 0.4, 0.6))
