"""The data centre: lamps grow busy, a rack door opens, a server slides out of its bay. 10 s.
`npm run cartoon-world -- clip datacentre-demo`."""
DUR = 10.0
EV = []
TEXTS = [
    {"id": "racks", "text": "Servers, rack after rack", "style": "label", "t0": 3.4, "t1": 6.0},
    {"id": "bay", "text": "One slides out", "style": "label", "t0": 7.6, "t1": 9.8},
]
S = {}


def ramp(t, a, b):
    return max(0.0, min(1.0, (t - a) / (b - a)))


def build(kit):
    S["place"] = kit.place("datacentre", light="dim")
    S["server"] = kit.computer("server", at=S["place"].point("empty-bay"))
    S["man"] = kit.person("hero", at=(-0.4, 1.2, 0), turn=-25)
    kit.label("racks", -0.4, 0.6, point=S["place"].point("door-rack"))
    x, y, z = S["server"].point("processor")
    kit.label("bay", -0.45, 0.45, point=(x, y - 0.9, z))  # where it stands once slid out


def update(t, kit):
    S["place"].set(t, busy=0.1 + 0.9 * ramp(t, 0.5, 6), door=ramp(t, 3, 4.5))
    S["server"].set(t, power=True, spun=t * 4, out=ramp(t, 6.5, 8), open=ramp(t, 8, 8.8), data={"network-board": (t - 8.8) * 0.7} if t >= 8.8 else None, heat=0.3)
    S["man"].set(t, moves=[(0.0, "wave"), (3.0, "point"), (5.0, "stand")], mood="happy", look=S["place"].point("door-rack") if t < 6 else S["place"].point("empty-bay"))
    if t < 3:
        kit.look((0, -6.5, 1.7), (0, 4, 1.25))
    elif t < 6:
        kit.look((-0.3, -2.4, 1.6), (0.9, 2.6, 1.1))
    else:
        kit.look((0.3, -4.6, 1.9), (1.5, 0.1, 1.15))
