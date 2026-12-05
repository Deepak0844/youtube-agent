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


CABLE_LENGTH = 48.0  # the cable runs from x -24 to 24
FISH, BUBBLES = 12, 18
BUBBLE_FROM = ((-2.6, 4.2, 0.9), (2.4, 5.0, 0.3), (-0.8, 6.5, 0.2))  # the rock, the kelp and a crack in the sand
RISE = 4.0  # how high a bubble goes before it is gone, metres


def signal_at(distance, length):
    """How far along a cable of this length a signal is (0 to 1) after so many metres: it wraps round."""
    return frac(distance / length)


def pulse_at(distance):
    """Where the signal's light is on the deep sea's cable after so many metres."""
    x = -CABLE_LENGTH / 2 + CABLE_LENGTH * signal_at(distance, CABLE_LENGTH)
    return [x, 3.0, seabed_height(x, 3.0) + 0.09]


def fish_at(t, index):
    """Where fish number `index` is at t: each swims its own slow ring, some one way, some the other."""
    speed = 0.25 + ((index * 29 + 3) % 17) / 17 * 0.25
    r = 1.5 + ((index * 13 + 5) % 7) * 0.4
    cx, cy, cz = -4.0 + ((index * 31 + 7) % 9), 4.0 + ((index * 17 + 2) % 7) * 1.1, 1.0 + ((index * 23 + 1) % 5) * 0.45
    a = (t * speed + index * 1.7) * (1 if index % 2 else -1)
    return [cx + r * math.cos(a), cy + 0.5 * r * math.sin(a), cz + 0.15 * math.sin(t * 1.3 + index)]


def bubble_at(t, index):
    """Where bubble number `index` is at t: rising from one of three places, wobbling, gone at RISE metres up."""
    x, y, z = BUBBLE_FROM[index % 3]
    k = frac(t * 0.6 / RISE + index * 0.137)
    return [x + 0.05 * math.sin(t * 5 + index), y + 0.04 * math.cos(t * 4 + index), z + RISE * k]


def check_set(place, light, key, value):
    """A value a film sets on a place, checked; what the place keeps."""
    if key == "signal":
        if light != "deep":
            raise ValueError('only "deep" has a cable: leave out signal.')
        if value is None:
            return None
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError("signal is metres along the cable: a number.")
        return value
    return amount(key, value)
