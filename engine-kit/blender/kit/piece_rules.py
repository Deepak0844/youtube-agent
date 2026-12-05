"""Pure rules of the ready cut-open pieces: what may move and where it is. No bpy, so the tests run them without Blender.
engine-kit/mango-world/kit/piece-rules.js holds the same rules; tests/unit/pieces-rules.test.ts holds the two equal.
Errors are ValueError; the piece classes raise them again as the kit's film error."""
import math



def amount(name, value):
    """A level or amount from 0 to 1, never silently changed."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0.0 <= value <= 1.0:
        raise ValueError(f"{name} must be a number from 0 to 1.")
    return float(value)


def ready(piece, was_set, drawn):
    """Where a part is follows t, so after the first frame a film sets the piece before asking (frames come in any order)."""
    if drawn and not was_set:
        raise ValueError(f"Call .set(t, ...) on {piece} in update before .point(...): its parts move with t.")
    return True


def known(piece, parts, name):
    if name not in parts:
        raise ValueError(f'"{name}" is not a part of {piece}. Parts: {", ".join(parts)}.')
    return name


def placed(point, at, scale):
    return [a + p * scale for p, a in zip(point, at)]


def water_state(sump, tank, pump, tap, rising=None, falling=None, drain=None):
    """What flows in home water now. The float switches the pump off when the tank is full; a dry sump stops it too."""
    sump, tank, tap = amount("sump", sump), amount("tank", tank), amount("tap", tap)
    for name, v in (("rising", rising), ("falling", falling), ("drain", drain)):
        if v is not None:
            amount(name, v)
    on = bool(pump) and sump > 0.05 and tank < 1
    rising = rising if rising is not None else (1.0 if on else 0.0)
    falling = falling if falling is not None else (1.0 if tank > 0 else 0.0)
    tap = tap if tank > 0 and falling >= 1 else 0.0
    drain = 0.0 if tap == 0 else (drain if drain is not None else tap)
    return {"pump": on, "rising": rising, "falling": falling, "tap": tap, "drain": drain}


def path_length(points):
    return sum(sum((b[i] - a[i]) ** 2 for i in range(3)) ** 0.5 for a, b in zip(points, points[1:]))


def at_distance(points, s):
    """The point s metres along a path of straight runs, held at its ends."""
    s = max(0.0, s)
    for a, b in zip(points, points[1:]):
        d = sum((b[i] - a[i]) ** 2 for i in range(3)) ** 0.5
        if s <= d and d > 0:
            return [a[i] + (b[i] - a[i]) * s / d for i in range(3)]
        s -= d
    return list(points[-1])


def beads(points, t, n):
    """n bright streaks on a path at t, each (point, unit direction): they move at FLOW metres a second, from its start
    to its end. The speed never follows an amount: an amount that changes over time would make them race."""
    length = path_length(points)
    out = []
    for k in range(n):
        s = (t * FLOW + k * length / n) % length
        a, b = at_distance(points, s), at_distance(points, min(s + 0.01, length))
        if b == a:
            a = at_distance(points, s - 0.01)
            b = at_distance(points, s)
        d = sum((b[i] - a[i]) ** 2 for i in range(3)) ** 0.5
        out.append((at_distance(points, s), [(b[i] - a[i]) / d for i in range(3)]))
    return out


FLOW = 0.9  # metres a second at full flow


COMPUTER_PATHS = ["network-board", "storage-memory", "memory-processor", "processor-network"]


def computer_state(form, open=0.0, power=False, spun=0.0, data=None, heat=0.0, out=0.0):
    """What a computer shows now. Off: the fan stands, no data moves, nothing is hot."""
    if form not in ("desktop", "server"):
        raise ValueError(f'computer form is "desktop" or "server", not "{form}".')
    if out and form != "server":
        raise ValueError("only a server slides out: leave out out=.")
    open, heat, out = amount("open", open), amount("heat", heat), amount("out", out)
    data = dict(data or {})
    for path in data:
        if path not in COMPUTER_PATHS:
            raise ValueError(f'"{path}" is not a path of the computer. Paths: {", ".join(COMPUTER_PATHS)}.')
    if not power:
        return {"open": open, "fan": 0.0, "data": {}, "heat": 0.0, "out": out}
    return {"open": open, "fan": spun * 360 % 360, "data": data, "heat": heat, "out": out}


ENGINE_OFFSETS = {1: 0, 2: 540, 3: 180, 4: 360}  # crank degrees each cylinder runs behind cylinder 1: fires 1, 3, 4, 2


def piston(angle, r, l):
    """How high the piston pin stands over the crank's middle, for a crank radius r and a rod l. 0 degrees: at the top."""
    a = math.radians(angle)
    return r * math.cos(a) + math.sqrt(l * l - (r * math.sin(a)) ** 2)


def piston_of(angle, cylinder, r, l):
    return piston(angle - ENGINE_OFFSETS[cylinder], r, l)


def engine_state(angle, cylinder=1):
    """The stroke of one cylinder and how far its valves are open and its plug sparks, 0 to 1. Angles wrap every 720:
    0 is the piston at the top with intake starting; intake, compression, power and exhaust take 180 each."""
    if isinstance(cylinder, bool) or not isinstance(cylinder, (int, float)) or cylinder not in ENGINE_OFFSETS:
        raise ValueError("an engine has cylinders 1 to 4.")
    a = (angle - ENGINE_OFFSETS[cylinder]) % 720
    phase = ("intake", "compression", "power", "exhaust")[int(a // 180)]
    return {"phase": phase, "intake": math.sin(math.pi * a / 180) if a < 180 else 0.0, "exhaust": math.sin(math.pi * (a - 540) / 180) if a >= 540 else 0.0,
            "spark": 1 - (a - 360) / 30 if 360 <= a < 390 else 0.0}
