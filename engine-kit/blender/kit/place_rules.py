"""Pure rules of the newer places, written again in engine-kit/mango-world/kit/place-rules.js and held equal by one test.

No Blender here: plain numbers in, plain numbers out. A wrong value raises ValueError with words for the film's AI."""
import math


def amount(name, value):
    if not 0 <= value <= 1:
        raise ValueError(f"{name} must be from 0 to 1.")
    return value


def frac(x):
    return x - math.floor(x)


def shown_place(chosen, places):
    """Which of the film's places shows: the one kit.go chose this frame, else the first."""
    if chosen is None:
        return 0
    if not (isinstance(chosen, int) and 0 <= chosen < len(places)):
        raise ValueError("kit.go takes a place that kit.place returned.")
    return chosen


def lamp_on(t, index, busy):
    """Whether a data centre lamp is lit at t. Each lamp blinks at its own pace; busy is the share of time it is lit."""
    amount("busy", busy)
    rate = 1.5 + ((index * 53 + 7) % 41) / 41 * 2.5
    phase = ((index * 37 + 11) % 97) / 97
    return frac(t * rate + phase) < busy


# ---------------- underwater ----------------
SURFACE = 8.0  # the sea's surface above the seabed, metres
RAYS = ((-3.0, 4.0, 0.9), (-0.6, 6.5, 1.4), (1.9, 3.6, 0.7), (3.6, 8.0, 1.2), (-5.6, 9.0, 1.0), (0.9, 11.0, 1.6), (6.2, 5.5, 0.8))
SLANT = (-1.4, 1.8)  # how far a light ray's top lies from its foot: the sun is high, a little behind and to the right


def seabed_height(x, y):
    """The sand's height: low ripples, rising gently behind the open water the camera looks into."""
    d = max(0.0, y - 2.5)
    return 0.05 * math.sin(0.9 * x + 0.4 * y) + 0.04 * math.sin(1.7 * y - 0.6 * x) + min(3.0, 0.02 * d * d)


def cable_points():
    """The deep sea's cable, lying on the seabed along x at y 3."""
    return [[x, 3.0, seabed_height(x, 3.0) + 0.09] for x in range(-24, 25)]


def ray_quads():
    """Shafts of light from the surface down to the seabed: four corners each, foot first."""
    out = []
    for x, y, w in RAYS:
        out.append([[x - w / 2, y, 0.0], [x + w / 2, y, 0.0], [x + w / 2 + SLANT[0], y + SLANT[1], SURFACE], [x - w / 2 + SLANT[0], y + SLANT[1], SURFACE]])
    return out
