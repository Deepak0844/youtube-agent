"""A computer, cut open: the desktop's cover opens, power on, the fan turns, data runs storage to memory to processor to
network and the processor warms; then a server slides out of its rack and opens. `npm run cartoon-world -- clip computer`."""
DUR = 12.0
EV = []
TEXTS = [
    {"id": "memory", "text": "Memory", "style": "label", "t0": 3.0, "t1": 5.5},
    {"id": "cpu", "text": "Processor", "style": "label", "t0": 8.6, "t1": 11.8},
]
S = {}


def ramp(t, a, b):
    return max(0.0, min(1.0, (t - a) / (b - a)))


def build(kit):
    kit.place("city", light="evening")
    S["pc"] = kit.computer(form="desktop", at=(-1.1, 0.0, 0.0))
    S["rack"] = kit.computer(form="server", at=(1.3, 0.0, 0.0))
    S["man"] = kit.person("hero", at=(-2.4, 0.5, 0), turn=-40)
    kit.label("memory", 0.45, 0.55, point=S["pc"].point("memory"))
    x, y, z = S["rack"].point("processor")
    kit.label("cpu", -0.45, 0.5, point=(x, y - 0.9, z))  # where it stands once slid out


def update(t, kit):
    on = t >= 2.0
    path = "storage-memory" if t < 4.2 else "memory-processor" if t < 5.0 else "processor-network"
    S["pc"].set(t, open=ramp(t, 0.5, 2.0), power=on, spun=max(0.0, t - 2.0) * 3, data={path: (t - 3.0) * 0.9} if t >= 3.0 else None, heat=ramp(t, 3.5, 5.5), mark="memory" if 3.0 <= t < 5.5 else None)
    S["rack"].set(t, open=ramp(t, 7.5, 8.5), power=True, spun=t * 4, data={"network-board": (t - 8.5) * 0.7} if t >= 8.5 else None, heat=0.4, out=ramp(t, 6.0, 7.5), mark="processor" if t >= 8.6 else None)
    S["man"].set(t, moves=[(0.0, "stand"), (2.0, "point"), (3.0, "stand")], look=S["pc"].point("fan") if t < 5.8 else S["rack"].point("processor"))
    if t < 5.8:
        kit.look((-1.0, -3.8, 1.4), (-1.1, 0.7, 1.15))
    elif t < 8.4:
        kit.look((1.0, -6.0, 1.8), (1.1, 0.0, 1.2))  # the whole rack, the server sliding out
    else:
        kit.look((1.3, -1.7, 3.3), (1.3, -0.45, 1.1))
